// Boxers without an LLM: they are used to balance the rules by simulation, and as a baseline for comparison.
// A bot receives the state of the fight, its number (0 or 1) and a random generator, and returns a sequence of actions.
import { ACTIONS, RULES } from './boxing.js';
import { pick } from './rng.js';

const repeat = action => () => Array(RULES.exchanges).fill(action);

// Answer that beats each action.
const COUNTER = { jab: 'garde', crochet: 'esquive', uppercut: 'jab', garde: 'uppercut', esquive: 'jab', recuperation: 'uppercut' };

// Action most played by the opponent in the previous round.
function favorite(state, me) {
    const last = state.rounds.at(-1);
    if (!last) return null;
    const counts = {};
    for (const action of last.sequences[1 - me]) counts[action] = (counts[action] ?? 0) + 1;
    return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
}

export const BOTS = {
    random: (state, me, rng) => Array.from({ length: RULES.exchanges }, () => pick(rng, ACTIONS)),
    jab: repeat('jab'),
    crochet: repeat('crochet'),
    uppercut: repeat('uppercut'),
    garde: repeat('garde'),
    esquive: repeat('esquive'),
    // Fixed combination, without looking at the opponent.
    routine: () => ['jab', 'crochet', 'garde', 'uppercut'],
    // Counters the opponent's favorite action of the previous round, and rests when stamina runs low.
    counter: (state, me, rng) => {
        const target = favorite(state, me);
        const answer = target ? COUNTER[target] : 'jab';
        const sequence = [answer, answer, pick(rng, ['jab', 'crochet', 'garde']), answer];
        if (state.boxers[me].stamina < 30) sequence[3] = 'recuperation';
        return sequence;
    },
    // Varies its punches and manages its stamina, without reading the opponent.
    manager: (state, me, rng) => {
        const tired = state.boxers[me].stamina < 40;
        return Array.from({ length: RULES.exchanges }, (_, i) =>
            tired && i % 2 === 0 ? 'recuperation' : pick(rng, ['jab', 'jab', 'crochet', 'uppercut', 'garde', 'esquive']));
    },
};
