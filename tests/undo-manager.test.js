import test from 'node:test';
import assert from 'node:assert/strict';
import { UndoManager } from '../js/game/UndoManager.js';

const config = {
    red: { control: 'human', difficulty: null },
    blue: { control: 'ai', difficulty: 'expert' }
};

test('undo is available only to human-controlled factions', () => {
    const manager = new UndoManager({ players: config });
    assert.deepEqual(manager.getControlledSides(), ['red']);
    assert.throws(() => manager.consumeUndo('blue'), TypeError);
});

test('AI-versus-AI matches expose no undo-controlled sides', () => {
    const manager = new UndoManager({ players: {
        red: { control: 'ai', difficulty: 'hard' },
        blue: { control: 'ai', difficulty: 'expert' }
    }});
    assert.deepEqual(manager.getControlledSides(), []);
});

test('undo configuration round-trips independently for both sides', () => {
    const manager = new UndoManager({ players: {
        red: { control: 'ai', difficulty: 'hard' },
        blue: { control: 'human', difficulty: null }
    }});
    const restored = UndoManager.fromJSON(manager.toJSON());
    assert.deepEqual(restored.playersConfig, manager.playersConfig);
    assert.deepEqual(restored.getControlledSides(), ['blue']);
});

test('legacy undo saves remain readable', () => {
    const restored = UndoManager.fromJSON({
        schemaVersion: 1, mode: 'pve', playerSide: 'red', maxUses: 3,
        players: { red: { uses: 0, coolingDown: false }, blue: { uses: 1, coolingDown: false } }
    });
    assert.deepEqual(restored.getControlledSides(), ['red']);
});
