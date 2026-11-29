import test from 'node:test';
import assert from 'node:assert/strict';
import { MatchTracker } from '../js/game/MatchTracker.js';
import { DIFFICULTY_LEVELS } from '../js/ai/DifficultyProfiles.js';

test('MatchTracker accepts all six supported AI difficulty levels', () => {
    for (const difficulty of DIFFICULTY_LEVELS) {
        assert.doesNotThrow(() => new MatchTracker({ mode: 'pve', difficulty }), difficulty);
    }
});

test('MatchTracker serializes and restores all six supported AI difficulty levels', () => {
    for (const difficulty of DIFFICULTY_LEVELS) {
        const tracker = new MatchTracker({ mode: 'pve', difficulty });
        const restored = MatchTracker.fromJSON(tracker.toJSON());
        assert.ok(restored, difficulty);
        assert.equal(restored.difficulty, difficulty);
    }
});

test('MatchTracker still rejects unsupported difficulty identifiers', () => {
    assert.throws(
        () => new MatchTracker({ mode: 'pve', difficulty: 'impossible' }),
        TypeError
    );
});


test('MatchTracker records AI-versus-AI match metadata', () => {
    const tracker = new MatchTracker({
        mode: 'ai-vs-ai',
        difficulty: 'expert',
        players: {
            red: { control: 'ai', difficulty: 'hard' },
            blue: { control: 'ai', difficulty: 'expert' }
        }
    });
    const restored = MatchTracker.fromJSON(tracker.toJSON());
    assert.ok(restored);
    assert.equal(restored.mode, 'ai-vs-ai');
    assert.equal(restored.playersConfig.red.difficulty, 'hard');
    assert.equal(restored.playersConfig.blue.difficulty, 'expert');
});
