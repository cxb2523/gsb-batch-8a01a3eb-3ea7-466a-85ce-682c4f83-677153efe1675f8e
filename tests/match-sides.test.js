import test from 'node:test';
import assert from 'node:assert/strict';
import { getAISide, getAISides, getAIConfig, getMatchMode, normalizeMatchConfig } from '../js/app/MatchSides.js';

test('legacy AI-side helper remains compatible', () => {
    assert.equal(getAISide('pve', 'red'), 'blue');
    assert.equal(getAISide('pve', 'blue'), 'red');
    assert.equal(getAISide('pvp', 'red'), null);
});

test('independent control combinations map to the expected match types', () => {
    const make = (red, blue) => normalizeMatchConfig({ players: {
        red: { control: red, difficulty: red === 'ai' ? 'medium' : null },
        blue: { control: blue, difficulty: blue === 'ai' ? 'expert' : null }
    }});
    assert.equal(getMatchMode(make('human', 'human')), 'pvp');
    assert.equal(getMatchMode(make('human', 'ai')), 'pve');
    assert.equal(getMatchMode(make('ai', 'human')), 'pve');
    assert.equal(getMatchMode(make('ai', 'ai')), 'ai-vs-ai');
    assert.deepEqual(getAISides(make('ai', 'ai')), ['red', 'blue']);
    assert.equal(getAIConfig(make('human', 'ai'), 'blue').difficulty, 'expert');
});

test('invalid control and difficulty configurations are rejected', () => {
    assert.throws(() => normalizeMatchConfig({ players: {
        red: { control: 'robot' }, blue: { control: 'human' }
    }}), TypeError);
    assert.throws(() => normalizeMatchConfig({ players: {
        red: { control: 'ai', difficulty: 'impossible' }, blue: { control: 'human' }
    }}), TypeError);
    assert.throws(() => getAISide('pve', 'green'), TypeError);
});
