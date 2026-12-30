import { describe, expect, it } from 'vitest';
import { ACTIONS, createFight, isValidSequence, playRound, RULES, totals } from './boxing.js';
import { createRng, pick } from './rng.js';

const four = action => Array(RULES.exchanges).fill(action);
const randomSequence = rng => Array.from({ length: RULES.exchanges }, () => pick(rng, ACTIONS));

function playAll(sequencesByRound) {
    let state = createFight();
    for (const sequences of sequencesByRound) {
        if (state.over) break;
        state = playRound(state, sequences);
    }
    return state;
}

describe('sequences', () => {
    it('accepts 4 known actions', () => {
        expect(isValidSequence(['jab', 'garde', 'esquive', 'uppercut'])).toBe(true);
    });

    it('refuses a sequence that is too short, an unknown action or anything but an array', () => {
        expect(isValidSequence(['jab', 'jab', 'jab'])).toBe(false);
        expect(isValidSequence(['jab', 'jab', 'jab', 'kick'])).toBe(false);
        expect(isValidSequence('jab')).toBe(false);
    });

    it('refuses to play a round with an invalid sequence', () => {
        expect(() => playRound(createFight(), [four('jab'), ['jab']])).toThrow();
    });
});

describe('resolving exchanges', () => {
    const firstExchange = (a, b) => playRound(createFight(), [[a, 'garde', 'garde', 'garde'], [b, 'garde', 'garde', 'garde']]).rounds[0].exchanges[0];

    it('the guard absorbs the jab and returns a counter', () => {
        expect(firstExchange('jab', 'garde').damage).toEqual([RULES.guardCounter.jab, 0]);
    });

    it('the uppercut goes through the guard', () => {
        expect(firstExchange('uppercut', 'garde').damage).toEqual([0, RULES.damage.uppercut]);
    });

    it('the dodge makes the uppercut miss and lands a counter', () => {
        expect(firstExchange('uppercut', 'esquive').damage).toEqual([RULES.dodgeCounter.uppercut, 0]);
    });

    it('the jab lands despite the dodge', () => {
        expect(firstExchange('jab', 'esquive').damage).toEqual([0, RULES.damage.jab]);
    });

    it('the faster jab weakens the uppercut', () => {
        expect(firstExchange('jab', 'uppercut').damage).toEqual([Math.round(RULES.damage.uppercut * RULES.slower[2]), RULES.damage.jab]);
    });

    it('a resting boxer takes more damage and gets stamina back', () => {
        const exchange = firstExchange('crochet', 'recuperation');
        expect(exchange.damage).toEqual([0, Math.round(RULES.damage.crochet * RULES.vulnerable)]);
        expect(exchange.stamina[1]).toBe(RULES.stamina);
    });

    it('a punch thrown without stamina loses its strength', () => {
        // 5 uppercuts drain the stamina, the 6th one is weakened.
        let state = playRound(createFight(), [four('uppercut'), four('garde')]);
        state = playRound(state, [four('uppercut'), four('garde')]);
        const weak = state.rounds[1].exchanges.at(-1);
        expect(weak.damage[1]).toBe(Math.round(RULES.damage.uppercut * RULES.tired));
    });
});

describe('end of the fight', () => {
    it('stops by KO as soon as health drops to zero', () => {
        const state = playAll(Array(RULES.rounds).fill([four('uppercut'), four('recuperation')]));
        expect(state).toMatchObject({ over: true, winner: 0, method: 'KO' });
        expect(state.boxers[1].health).toBe(0);
        expect(state.rounds.length).toBeLessThan(RULES.rounds);
    });

    it('goes to points after the last round', () => {
        const state = playAll(Array(RULES.rounds).fill([['jab', 'garde', 'garde', 'garde'], four('esquive')]));
        expect(state).toMatchObject({ over: true, winner: 0, method: 'points' });
        expect(totals(state)).toEqual([10 * RULES.rounds, 9 * RULES.rounds]);
    });

    it('declares a draw when nobody lands a punch', () => {
        const state = playAll(Array(RULES.rounds).fill([four('garde'), four('garde')]));
        expect(state).toMatchObject({ over: true, winner: null, method: 'nul' });
    });

    it('refuses to play after the end', () => {
        const state = playAll(Array(RULES.rounds).fill([four('garde'), four('garde')]));
        expect(() => playRound(state, [four('jab'), four('jab')])).toThrow();
    });
});

describe('fairness', () => {
    it('does not modify the state received', () => {
        const state = createFight();
        const copy = structuredClone(state);
        playRound(state, [four('uppercut'), four('jab')]);
        expect(state).toEqual(copy);
    });

    it('gives the opposite result when the two boxers are swapped', () => {
        const rng = createRng(2026);
        for (let fight = 0; fight < 200; fight++) {
            const rounds = Array.from({ length: RULES.rounds }, () => [randomSequence(rng), randomSequence(rng)]);
            const normal = playAll(rounds);
            const swapped = playAll(rounds.map(([a, b]) => [b, a]));
            expect(swapped.method).toBe(normal.method);
            expect(swapped.winner).toBe(normal.winner === null ? null : 1 - normal.winner);
            expect(swapped.boxers).toEqual([...normal.boxers].reverse());
        }
    });
});
