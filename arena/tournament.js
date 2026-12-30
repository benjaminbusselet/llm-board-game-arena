// Tournament qualifiers, following arena/RULES.md. State in arena/tournament.json, resumes automatically.
// Usage:
//   npm run arena:tournament -- --seed <integer>  creates the tournament and draws the playoffs, without playing (publish the seed before playing)
//   npm run arena:tournament -- --limit <n>       plays n fights at most, then stops (provider quotas)
//   npm run arena:tournament -- --results         shows the state of the zones
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { pairUp, planPlayoffs, resolveMatch, rngFor } from './tournament-logic.js';

const { values } = parseArgs({ options: { seed: { type: 'string' }, limit: { type: 'string' }, results: { type: 'boolean', default: false } } });
const STATE_FILE = new URL('./tournament.json', import.meta.url);
const DAY_MS = 24 * 3600 * 1000;
const LOG_DIR = new URL('./tournament-logs/', import.meta.url);
const save = state => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n');

// Copies the JSONL log of a fight into a folder tracked by Git. Returns the path relative to the repository.
function archive(file) {
    mkdirSync(LOG_DIR, { recursive: true });
    copyFileSync(file, new URL(basename(file), LOG_DIR));
    return `arena/tournament-logs/${basename(file)}`;
}

// Published with the seed: these tags feed the draws and must never change.
const DRAW_TAG = { playoff: 'barrage', main: 'principal' };
const ROUND_NAME = DRAW_TAG; // also the names shown

const newMatch = (state, zone, round, [a, b]) => ({ id: `${zone}/${DRAW_TAG[round]}/${a}~${b}`, zone, round, a, b, fights: [], cancelled: {}, incidents: [], postponedUntil: null, winner: null, reason: null });
const matchesOf = (state, zone, round) => state.matches.filter(m => m.zone === zone && (!round || m.round === round));

// Creates the next round of a zone once the previous one is over.
function advance(state) {
    for (const zone of state.zones) {
        if (zone.done) continue;
        const done = round => matchesOf(state, zone.publisher, round).every(m => m.winner);
        if (!zone.playoffsDrawn) {
            const plan = planPlayoffs(zone.candidates, zone.places, rngFor(state.seed, zone.publisher, 'barrages'));
            zone.playoffsDrawn = true;
            zone.byes = plan.byes;
            state.matches.push(...plan.pairs.map(pair => newMatch(state, zone.publisher, 'playoff', pair)));
        }
        if (!zone.mainDrawn && done('playoff')) {
            const survivors = [...zone.byes, ...matchesOf(state, zone.publisher, 'playoff').map(m => m.winner)];
            zone.mainDrawn = true;
            state.matches.push(...pairUp(survivors, rngFor(state.seed, zone.publisher, 'principal')).map(pair => newMatch(state, zone.publisher, 'main', pair)));
        }
        if (zone.mainDrawn && done('main')) {
            zone.done = true;
            zone.qualified = matchesOf(state, zone.publisher, 'main').map(m => m.winner);
        }
    }
}

function init(seed) {
    if (!/^\d+$/.test(seed)) throw new Error('La graine est un entier positif.');
    const { zones } = JSON.parse(readFileSync(new URL('./participants.json', import.meta.url), 'utf8'));
    const state = {
        seed: Number(seed),
        createdAt: new Date().toISOString(),
        zones: zones.filter(z => z.models.length > z.places).map(z => ({ publisher: z.publisher, places: z.places, candidates: z.models })),
        matches: [],
    };
    advance(state);
    save(state);
    console.log(`Tournoi créé avec la graine ${state.seed} : ${state.matches.length} barrages tirés.`);
    console.log('Publier arena/tournament.json (commit et push) avant de jouer, puis relancer sans --seed.');
}

// Plays a fight in a fight.js process. Returns { ok: true, fight } or { ok: false, kind: 'cancelled' | 'not-started', model }.
function playFight(p1, p2) {
    const run = spawnSync(process.execPath, ['--env-file-if-exists=.env', 'arena/fight.js', '--p1', p1, '--p2', p2, '--quiet'], { encoding: 'utf8' });
    if (run.status !== 0) {
        const text = run.stderr ?? '';
        const refused = text.match(/un modèle ne répond pas : (\S+) : /);
        const cancelled = text.match(/panne côté (\S+) :/);
        return { ok: false, kind: refused ? 'not-started' : 'cancelled', model: (refused ?? cancelled)?.[1] ?? null, detail: text.slice(0, 300) };
    }
    const file = run.stdout.match(/Journal : (.+)/)[1];
    const events = readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    const end = events.find(e => e.event === 'end');
    const rounds = events.filter(e => e.event === 'round');
    const ids = [p1, p2];
    const byId = list => Object.fromEntries(ids.map((id, i) => [id, list[i]]));
    const sum = (i, pick) => rounds.reduce((total, r) => total + (pick(r.choices[i]) ?? 0), 0);
    const perBoxer = pick => byId(ids.map((_, i) => sum(i, pick)));
    return {
        ok: true,
        fight: {
            log: archive(file),
            winner: end.winner,
            method: end.method,
            points: byId(end.points),
            health: byId(end.health),
            faults: byId(ids.map((_, i) => rounds.filter(r => r.choices[i].fault).length)),
            tokens: byId(ids.map((_, i) => ({
                prompt: sum(i, c => c.usage?.prompt_tokens),
                completion: sum(i, c => c.usage?.completion_tokens),
            }))),
            latencyMs: perBoxer(c => c.latencyMs),
            waitMs: perBoxer(c => c.access?.waitMs),
        },
    };
}

function forfeit(match, loser, reason) {
    match.winner = loser === match.a ? match.b : match.a;
    match.reason = `forfait de ${loser} (${reason})`;
}

// Plays the next fight of a match. Returns true if a fight took place, false if the match is postponed or over.
function playNext(state, match) {
    if (match.postponedUntil && Date.now() < Date.parse(match.postponedUntil)) return false;
    const swap = match.fights.length % 2 === 1; // The boxers take turns being called first, with no effect on the game.
    const [p1, p2] = swap ? [match.b, match.a] : [match.a, match.b];
    console.log(`Combat ${match.fights.length + 1} : ${match.a} contre ${match.b}`);
    const result = playFight(p1, p2);

    if (result.ok) {
        match.fights.push(result.fight);
        match.postponedUntil = null;
        console.log(`  Résultat : ${result.fight.winner ?? 'nul'} (${result.fight.method})`);
    } else if (result.kind === 'not-started') {
        // §9: postponed by 24 hours, only once, then forfeit.
        (match.incidents ??= []).push({ date: new Date().toISOString(), type: 'not-started', model: result.model, detail: result.detail });
        if (match.postponed) forfeit(match, result.model, 'ne répond pas au test d’avant-match');
        else { match.postponed = true; match.postponedUntil = new Date(Date.now() + DAY_MS).toISOString(); }
        console.log(`  Non lancé (${result.model}) : ${match.winner ? match.reason : 'match reporté de 24 h'}`);
    } else {
        // §9: fight cancelled and replayed; two cancellations by the same model = forfeit.
        console.log(`  Annulé, panne côté ${result.model} : ${result.detail}`);
        (match.incidents ??= []).push({ date: new Date().toISOString(), type: 'cancelled', model: result.model, detail: result.detail });
        if (result.model) {
            match.cancelled[result.model] = (match.cancelled[result.model] ?? 0) + 1;
            if (match.cancelled[result.model] >= 2) forfeit(match, result.model, 'deux combats annulés');
        }
    }

    if (!match.winner) {
        const decision = resolveMatch(match, rngFor(state.seed, match.id, 'tirage'));
        if (decision.done) { match.winner = decision.winner; match.reason = decision.reason; }
    }
    if (match.winner) console.log(`  Match gagné par ${match.winner} (${match.reason})`);
    save(state);
    return result.ok;
}

function report(state) {
    for (const zone of state.zones) {
        console.log(`\n${zone.publisher} : ${zone.places} places, ${zone.candidates.length} candidats${zone.done ? ', terminé' : ''}`);
        for (const m of matchesOf(state, zone.publisher)) {
            const score = m.winner ? `→ ${m.winner} (${m.reason})` : `${m.fights.length} combat(s) joué(s)${m.postponedUntil ? `, reporté au ${m.postponedUntil}` : ''}`;
            console.log(`  ${ROUND_NAME[m.round].padEnd(9)} ${m.a} / ${m.b} ${score}`);
        }
        if (zone.done) console.log(`  Qualifiés : ${zone.qualified.join(', ')}`);
    }
}

if (values.seed !== undefined) {
    if (existsSync(STATE_FILE)) throw new Error('arena/tournament.json existe déjà : la graine ne change plus.');
    init(values.seed);
    process.exit(0);
}
if (!existsSync(STATE_FILE)) throw new Error('Aucun tournoi. Créer avec --seed <entier>.');
const state = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
if (values.results) { report(state); process.exit(0); }

let remaining = values.limit === undefined ? Infinity : Number(values.limit);
for (let progress = true; progress && remaining > 0;) {
    progress = false;
    advance(state);
    save(state);
    // A match is played to the end before the next one, in the order of state.matches. A postponed match is skipped.
    const match = state.matches.find(m => !m.winner && !(m.postponedUntil && Date.now() < Date.parse(m.postponedUntil)));
    if (!match) break;
    while (!match.winner && remaining > 0) {
        if (playNext(state, match)) remaining--;
        if (match.postponedUntil) break; // Not started: postponed by 24 h, the next match goes ahead.
    }
    progress = true; // Match over, postponed or stopped by the limit: the next round may open.
}
report(state);
console.log(`\nFichier : ${fileURLToPath(STATE_FILE)}`);
