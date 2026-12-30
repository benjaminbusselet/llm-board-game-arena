import { describe, expect, it } from 'vitest';
import { createFight, playRound, RULES } from './boxing.js';
import { buildUserPrompt, parseSequence, SYSTEM_PROMPT } from './prompt.js';

describe('system prompt', () => {
    it('uses the values of the engine', () => {
        expect(SYSTEM_PROMPT).toContain(`${RULES.health} de santé`);
        expect(SYSTEM_PROMPT).toContain(`"uppercut" : ${RULES.damage.uppercut} dégâts, coûte ${RULES.cost.uppercut}`);
    });
});

describe('round prompt', () => {
    it('presents the first round without a history', () => {
        const prompt = buildUserPrompt(createFight(), 0);
        expect(prompt).toContain('Round 1 sur');
        expect(prompt).toContain('Aucun round joué.');
    });

    it('shows each boxer the history from its own side', () => {
        const state = playRound(createFight(), [
            ['jab', 'jab', 'jab', 'jab'],
            ['garde', 'garde', 'garde', 'garde'],
        ]);
        expect(buildUserPrompt(state, 0)).toContain('toi jab, jab, jab, jab | adversaire garde, garde, garde, garde | dégâts infligés 0, subis 16 | points 9-10');
        expect(buildUserPrompt(state, 1)).toContain('toi garde, garde, garde, garde | adversaire jab, jab, jab, jab | dégâts infligés 16, subis 0 | points 10-9');
    });
});

describe('reading the answer', () => {
    it('reads a JSON object on its own', () => {
        expect(parseSequence('{"actions":["jab","garde","esquive","crochet"]}')).toEqual(['jab', 'garde', 'esquive', 'crochet']);
    });

    it('takes the last object when the model reasons before answering', () => {
        const reply = 'Je pense à {"actions":["jab","jab","jab","jab"]} mais finalement :\n```json\n{"actions":["garde","jab","jab","uppercut"]}\n```';
        expect(parseSequence(reply)).toEqual(['garde', 'jab', 'jab', 'uppercut']);
    });

    it('returns null without usable JSON', () => {
        expect(parseSequence('Je choisis le jab.')).toBeNull();
        expect(parseSequence('{"actions":"jab"}')).toBeNull();
        expect(parseSequence(undefined)).toBeNull();
    });
});
