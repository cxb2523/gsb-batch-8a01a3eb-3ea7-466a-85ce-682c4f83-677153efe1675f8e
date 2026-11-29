import test from 'node:test';
import assert from 'node:assert/strict';
import { AppState } from '../js/app/AppState.js';
import { DIFFICULTY_LEVELS } from '../js/ai/DifficultyProfiles.js';

const pvp = { players: {
    red: { control: 'human', difficulty: null },
    blue: { control: 'human', difficulty: null }
}};

test('application starts at the main menu', () => {
    const app = new AppState();
    assert.equal(app.screen, 'menu');
    assert.equal(app.matchConfig, null);
});

test('setup navigation does not create a match', () => {
    const app = new AppState();
    assert.equal(app.openSetup(), 'setup');
    assert.equal(app.matchConfig, null);
});

test('starting a match stores an immutable independent player configuration', () => {
    const app = new AppState();
    const config = { players: {
        red: { control: 'human', difficulty: null },
        blue: { control: 'ai', difficulty: 'hard' }
    }};
    const saved = app.startMatch(config);
    config.players.blue.difficulty = 'easy';
    assert.equal(app.screen, 'game');
    assert.equal(saved.players.blue.difficulty, 'hard');
    assert.equal(Object.isFrozen(saved.players), true);
    assert.equal(Object.isFrozen(saved.players.blue), true);
});

test('invalid player configurations are rejected', () => {
    const app = new AppState();
    assert.throws(() => app.startMatch({ players: { red: { control: 'robot' }, blue: { control: 'human' } } }), TypeError);
    assert.throws(() => app.startMatch({ players: { red: { control: 'ai', difficulty: 'impossible' }, blue: { control: 'human' } } }), TypeError);
    assert.throws(() => app.startMatch({ players: { red: { control: 'human', difficulty: 'expert' }, blue: { control: 'human' } } }), TypeError);
});

test('returning to the menu does not mutate the match configuration', () => {
    const app = new AppState();
    app.startMatch(pvp);
    app.returnToMenu();
    assert.equal(app.screen, 'menu');
    assert.deepEqual(app.matchConfig, pvp);
});

test('result and replay are valid navigation states', () => {
    const app = new AppState();
    app.startMatch(pvp);
    assert.equal(app.navigate('result'), 'result');
    assert.equal(app.openReplay(), 'replay');
    assert.equal(app.screen, 'replay');
    assert.throws(() => app.navigate('unknown'), TypeError);
});

test('all six AI difficulty levels are accepted independently for either side', () => {
    for (const side of ['red', 'blue']) {
        for (const difficulty of DIFFICULTY_LEVELS) {
            const players = {
                red: { control: 'human', difficulty: null },
                blue: { control: 'human', difficulty: null }
            };
            players[side] = { control: 'ai', difficulty };
            const config = new AppState().startMatch({ players });
            assert.equal(config.players[side].difficulty, difficulty);
        }
    }
});
