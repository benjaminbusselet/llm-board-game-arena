// Pure logic of the qualifiers (no network, no file), following arena/RULES.md §5, §6 and §8.
import { createRng } from './rng.js';

// Turns a text into a numeric seed: one draw per zone and phase, independent of the order of the matches.
export function hashSeed(text) {
    let h = 2166136261;
    for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return h >>> 0;
}

export const rngFor = (seed, ...parts) => createRng(hashSeed([seed, ...parts].join('|')));

export function shuffle(rng, array) {
    const a = [...array];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

const toPairs = list => Array.from({ length: list.length / 2 }, (_, i) => [list[2 * i], list[2 * i + 1]]);

// §6: bring the zone down to 2 × places candidates with playoffs drawn at random. The others get a bye.
export function planPlayoffs(candidates, places, rng) {
    const playoffs = candidates.length - 2 * places;
    if (playoffs < 0) throw new Error(`Zone impossible : ${candidates.length} candidats pour ${places} places`);
    const shuffled = shuffle(rng, candidates);
    return { pairs: toPairs(shuffled.slice(0, 2 * playoffs)), byes: shuffled.slice(2 * playoffs) };
}

// Next round: random draw of the remaining models into pairs.
export const pairUp = (models, rng) => toPairs(shuffle(rng, models));

const sum = (fights, key, id) => fights.reduce((total, f) => total + (f[key][id] ?? 0), 0);

// §5: decides a match of 2 fights. Returns { done: false } while a fight or the extra fight is missing.
// A fight: { winner: id | null, points: { id: n }, health: { id: n }, faults: { id: n } }.
export function resolveMatch({ a, b, fights }, tiebreakRng) {
    if (fights.length < 2) return { done: false };
    const wins = id => fights.filter(f => f.winner === id).length;
    if (wins(a) !== wins(b)) return { done: true, winner: wins(a) > wins(b) ? a : b, reason: 'combats gagnés' };

    const firstTwo = fights.slice(0, 2);
    const points = [sum(firstTwo, 'points', a), sum(firstTwo, 'points', b)];
    if (points[0] !== points[1]) return { done: true, winner: points[0] > points[1] ? a : b, reason: 'points des juges' };

    const healthGap = [sum(firstTwo, 'health', a) - sum(firstTwo, 'health', b)];
    if (healthGap[0] !== 0) return { done: true, winner: healthGap[0] > 0 ? a : b, reason: 'différence de santé' };

    if (fights.length === 2) return { done: false }; // Extra fight to play.

    const faults = [sum(fights, 'faults', a), sum(fights, 'faults', b)];
    if (faults[0] !== faults[1]) return { done: true, winner: faults[0] < faults[1] ? a : b, reason: 'moins de fautes' };
    return { done: true, winner: tiebreakRng() < 0.5 ? a : b, reason: 'tirage au sort' };
}
