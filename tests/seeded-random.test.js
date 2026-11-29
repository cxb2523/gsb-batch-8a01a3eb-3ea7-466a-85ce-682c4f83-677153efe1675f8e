import test from 'node:test';
import assert from 'node:assert/strict';
import { createRandom, createRandomSeed, normalizeSeed, MAX_SEED } from '../js/core/SeededRandom.js';

test('the same seed produces the same pseudo-random sequence', () => {
    const first = createRandom(123456789);
    const second = createRandom(123456789);
    assert.deepEqual(Array.from({ length: 20 }, first), Array.from({ length: 20 }, second));
});

test('different seeds produce different sequences', () => {
    const first = createRandom(123);
    const second = createRandom(456);
    assert.notDeepEqual(Array.from({ length: 8 }, first), Array.from({ length: 8 }, second));
});

test('seed zero and the maximum unsigned 32-bit seed are valid', () => {
    assert.equal(normalizeSeed(0), 0);
    assert.equal(normalizeSeed(MAX_SEED), MAX_SEED);
    assert.throws(() => normalizeSeed(-1), TypeError);
    assert.throws(() => normalizeSeed(MAX_SEED + 1), TypeError);
    assert.throws(() => normalizeSeed(1.5), TypeError);
});

test('generated seeds are valid unsigned 32-bit integers', () => {
    const seed = createRandomSeed();
    assert.ok(Number.isInteger(seed));
    assert.ok(seed >= 0 && seed <= MAX_SEED);
});
