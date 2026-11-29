import test from 'node:test';
import assert from 'node:assert/strict';
import { createRematchConfig } from '../js/app/RematchConfig.js';
import { DIFFICULTY_LEVELS } from '../js/ai/DifficultyProfiles.js';

const humanVsHuman = { players: {
    red: { control: 'human', difficulty: null },
    blue: { control: 'human', difficulty: null }
}};

test('rematch preserves PVP configuration as a fresh immutable snapshot', () => {
    const next = createRematchConfig(humanVsHuman);
    assert.deepEqual(next, humanVsHuman);
    assert.notEqual(next, humanVsHuman);
    assert.equal(Object.isFrozen(next), true);
});

test('rematch preserves independent AI difficulties for both sides', () => {
    for (const redDifficulty of DIFFICULTY_LEVELS) {
        for (const blueDifficulty of DIFFICULTY_LEVELS) {
            const next = createRematchConfig({ players: {
                red: { control: 'ai', difficulty: redDifficulty },
                blue: { control: 'ai', difficulty: blueDifficulty }
            }});
            assert.equal(next.players.red.difficulty, redDifficulty);
            assert.equal(next.players.blue.difficulty, blueDifficulty);
        }
    }
});

test('legacy PVP and PVE configurations remain readable', () => {
    assert.equal(createRematchConfig({ mode: 'pvp', difficulty: 'medium', playerSide: 'red' }).players.blue.control, 'human');
    const legacyPve = createRematchConfig({ mode: 'pve', difficulty: 'hard', playerSide: 'blue' });
    assert.equal(legacyPve.players.red.control, 'ai');
    assert.equal(legacyPve.players.red.difficulty, 'hard');
    assert.equal(legacyPve.players.blue.control, 'human');
});

test('rematch rejects incomplete or invalid configurations', () => {
    assert.throws(() => createRematchConfig(null), TypeError);
    assert.throws(() => createRematchConfig({ players: { red: { control: 'ai', difficulty: 'unknown' }, blue: { control: 'human' } } }), TypeError);
});
