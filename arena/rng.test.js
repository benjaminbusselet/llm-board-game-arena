import { describe, expect, it } from 'vitest';
import { createRng, pick } from './rng.js';

describe('random generator of the draws', () => {
    it('gives the same series for the same seed', () => {
        const a = createRng(2026);
        const b = createRng(2026);
        expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    });

    it('gives another series for another seed', () => {
        expect(createRng(1)()).not.toBe(createRng(2)());
    });

    it('picks an element of the array', () => {
        const items = ['a', 'b', 'c'];
        expect(items).toContain(pick(createRng(7), items));
    });
});
