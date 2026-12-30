import { describe, expect, it } from 'vitest';
import { createRng } from './rng.js';
import { hashSeed, pairUp, planPlayoffs, resolveMatch, rngFor } from './tournament-logic.js';

const fight = (a, b, winner, { points = [10, 10], health = [10, 10], faults = [0, 0] } = {}) => ({
    winner,
    points: { [a]: points[0], [b]: points[1] },
    health: { [a]: health[0], [b]: health[1] },
    faults: { [a]: faults[0], [b]: faults[1] },
});
const match = fights => ({ a: 'A', b: 'B', fights });
const rng = createRng(1);

describe('playoffs', () => {
    const names = n => Array.from({ length: n }, (_, i) => `m${i}`);
    it.each([
        [9, 3, 3, 3], // Cohere
        [7, 3, 1, 5], // Google
        [5, 2, 1, 3], // NVIDIA
        [2, 1, 0, 2], // Liquid
    ])('%i candidates, %i places: %i playoffs, %i byes', (n, places, playoffs, byes) => {
        const plan = planPlayoffs(names(n), places, createRng(7));
        expect(plan.pairs).toHaveLength(playoffs);
        expect(plan.byes).toHaveLength(byes);
        expect(new Set([...plan.pairs.flat(), ...plan.byes]).size).toBe(n);
    });
    it('refuses a zone with fewer than 2 × places candidates', () => {
        expect(() => planPlayoffs(names(3), 2, createRng(1))).toThrow();
    });
    it('replays the same draw with the same seed', () => {
        const draw = seed => planPlayoffs(names(9), 3, rngFor(seed, 'Cohere', 'barrages'));
        expect(draw(42)).toEqual(draw(42));
        expect(draw(42)).not.toEqual(draw(43));
    });
    it('pairs all the models', () => {
        expect(pairUp(names(6), createRng(3)).flat().sort()).toEqual(names(6).sort());
    });
    it('hashSeed is stable', () => {
        expect(hashSeed('a|b')).toBe(hashSeed('a|b'));
    });
});

describe('match decision', () => {
    it('waits for the second fight', () => {
        expect(resolveMatch(match([fight('A', 'B', 'A')]), rng).done).toBe(false);
    });
    it('most fights won takes the match', () => {
        expect(resolveMatch(match([fight('A', 'B', 'A'), fight('A', 'B', 'A')]), rng)).toMatchObject({ winner: 'A', reason: 'combats gagnés' });
        expect(resolveMatch(match([fight('A', 'B', 'B'), fight('A', 'B', null)]), rng)).toMatchObject({ winner: 'B' });
    });
    it('1-1 tie: points of the judges', () => {
        const fights = [fight('A', 'B', 'A', { points: [58, 57] }), fight('A', 'B', 'B', { points: [55, 57] })];
        expect(resolveMatch(match(fights), rng)).toMatchObject({ winner: 'B', reason: 'points des juges' });
    });
    it('equal points: health difference', () => {
        const fights = [fight('A', 'B', 'A', { health: [30, 10] }), fight('A', 'B', 'B', { health: [20, 25] })];
        expect(resolveMatch(match(fights), rng)).toMatchObject({ winner: 'A', reason: 'différence de santé' });
    });
    it('all equal: extra fight, then its winner', () => {
        const fights = [fight('A', 'B', 'A'), fight('A', 'B', 'B')];
        expect(resolveMatch(match(fights), rng).done).toBe(false);
        expect(resolveMatch(match([...fights, fight('A', 'B', 'B')]), rng)).toMatchObject({ winner: 'B', reason: 'combats gagnés' });
    });
    it('extra fight drawn: faults, then random draw', () => {
        const base = [fight('A', 'B', 'A'), fight('A', 'B', 'B')];
        expect(resolveMatch(match([...base, fight('A', 'B', null, { faults: [2, 0] })]), rng)).toMatchObject({ winner: 'B', reason: 'moins de fautes' });
        expect(resolveMatch(match([...base, fight('A', 'B', null)]), () => 0.9)).toMatchObject({ winner: 'B', reason: 'tirage au sort' });
    });
});
