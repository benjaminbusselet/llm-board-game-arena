// Boxing engine: pure functions, no randomness, no network call.
// All the numbers are in RULES: it is the only source, used by the prompt and the rulebook.

export const ACTIONS = ['jab', 'crochet', 'uppercut', 'garde', 'esquive', 'recuperation'];

export const RULES = {
    rounds: 6,
    exchanges: 4, // Actions per round.
    health: 110,
    stamina: 100,
    damage: { jab: 5, crochet: 11, uppercut: 18 },
    speed: { jab: 3, crochet: 2, uppercut: 1 }, // Punch against punch: the faster one weakens the slower one.
    slower: [1, 0.75, 0.25], // Share of the damage kept by a punch that is 0, 1 or 2 speed steps behind.
    cost: { jab: 8, crochet: 14, uppercut: 20, garde: 4, esquive: 8, recuperation: 0 },
    recovery: 20, // Stamina given back by a rest.
    roundRecovery: 8, // Stamina given back to each boxer between two rounds.
    tired: 0.25, // Share of the damage of a punch thrown without the required stamina.
    vulnerable: 1.5, // Damage multiplier against a resting boxer.
    guard: { jab: 0, crochet: 0.5, uppercut: 1 }, // Share of the damage that goes through the guard.
    guardCounter: { jab: 4 }, // Damage returned to the attacker by the guard.
    dodge: { jab: 1, crochet: 0, uppercut: 0 }, // Share of the damage that lands despite the dodge.
    dodgeCounter: { crochet: 4, uppercut: 8 }, // Damage of the counter after a successful dodge.
};

export function createFight() {
    const boxer = () => ({ health: RULES.health, stamina: RULES.stamina });
    return { boxers: [boxer(), boxer()], rounds: [], over: false, winner: null, method: null };
}

export function isValidSequence(sequence) {
    return Array.isArray(sequence) && sequence.length === RULES.exchanges && sequence.every(a => ACTIONS.includes(a));
}

// Damage dealt by a punch, and damage of the counter taken in return, depending on the opposing action.
function strike(attack, defense, power) {
    if (!(attack in RULES.damage)) return { dealt: 0, countered: 0 };
    const base = RULES.damage[attack] * power;
    if (defense === 'recuperation') return { dealt: base * RULES.vulnerable, countered: 0 };
    if (defense === 'garde') return { dealt: base * RULES.guard[attack], countered: RULES.guardCounter[attack] ?? 0 };
    if (defense === 'esquive') return { dealt: base * RULES.dodge[attack], countered: RULES.dodgeCounter[attack] ?? 0 };
    const gap = Math.max(0, RULES.speed[defense] - RULES.speed[attack]);
    return { dealt: base * RULES.slower[gap], countered: 0 };
}

// Resolves an exchange: both actions are played at the same time.
function resolveExchange(boxers, actions) {
    const power = boxers.map((b, i) => (b.stamina >= RULES.cost[actions[i]] ? 1 : RULES.tired));
    const strikes = [strike(actions[0], actions[1], power[0]), strike(actions[1], actions[0], power[1])];
    const damage = [0, 1].map(i => Math.round(strikes[1 - i].dealt + strikes[i].countered));
    const next = boxers.map((b, i) => {
        const spent = Math.max(0, b.stamina - RULES.cost[actions[i]]);
        const stamina = actions[i] === 'recuperation' ? Math.min(RULES.stamina, spent + RULES.recovery) : spent;
        return { health: Math.max(0, b.health - damage[i]), stamina };
    });
    return { boxers: next, damage };
}

// Plays a full round from the two sequences. Returns a new state, the old one is not modified.
export function playRound(state, sequences) {
    if (state.over) throw new Error('Le combat est terminé');
    if (!sequences.every(isValidSequence)) throw new Error('Séquence invalide');

    let boxers = state.boxers;
    const exchanges = [];
    const taken = [0, 0];
    let knockout = false;
    for (let i = 0; i < RULES.exchanges && !knockout; i++) {
        const actions = [sequences[0][i], sequences[1][i]];
        const result = resolveExchange(boxers, actions);
        boxers = result.boxers;
        taken[0] += result.damage[0];
        taken[1] += result.damage[1];
        exchanges.push({ actions, damage: result.damage, health: boxers.map(b => b.health), stamina: boxers.map(b => b.stamina) });
        knockout = boxers.some(b => b.health === 0);
    }

    // The judges: the boxer who took less damage in the round scores 10, the other 9.
    const scores = taken[0] === taken[1] ? [10, 10] : taken[0] < taken[1] ? [10, 9] : [9, 10];
    const rounds = [...state.rounds, { number: state.rounds.length + 1, sequences, exchanges, scores }];
    const next = { boxers, rounds, over: false, winner: null, method: null };

    if (knockout) {
        const [a, b] = boxers.map(x => x.health);
        return { ...next, over: true, winner: a === b ? null : a > b ? 0 : 1, method: a === b ? 'double KO' : 'KO' };
    }
    if (rounds.length === RULES.rounds) {
        const [a, b] = totals(next);
        return { ...next, over: true, winner: a === b ? null : a > b ? 0 : 1, method: a === b ? 'nul' : 'points' };
    }
    next.boxers = boxers.map(b => ({ ...b, stamina: Math.min(RULES.stamina, b.stamina + RULES.roundRecovery) }));
    return next;
}

// Total of the judges' points for each boxer.
export function totals(state) {
    return [0, 1].map(i => state.rounds.reduce((sum, round) => sum + round.scores[i], 0));
}
