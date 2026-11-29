'use strict';

/**
 * Headless acceptance tests for the board reset / load cleanup path.
 *
 * Run with:  node test/acceptance.test.js
 */

const assert = require('assert');
const { createHarness } = require('./harness');

const results = [];

function test(name, fn) {
    const harness = createHarness();
    try {
        fn(harness);
        results.push({ name, ok: true });
        console.log(`  PASS  ${name}`);
    } catch (error) {
        results.push({ name, ok: false, error });
        console.log(`  FAIL  ${name}`);
        console.log(`        ${error && error.stack ? error.stack.split('\n').slice(0, 4).join('\n        ') : error}`);
    }
}

function assertEmptyScene(game) {
    assert.strictEqual(game.get('balls.length'), 0, 'balls should be empty');
    assert.strictEqual(game.get('particles.length'), 0, 'particles should be empty');
}

function assertSceneSize(game, rows = 9, cols = 12) {
    assert.strictEqual(game.get('board.pieces.length'), rows * cols, 'board should be fully populated');
    for (let index = 0; index < rows * cols; index++) {
        assert.ok(game.get(`board.pieces[${index}]`), `board cell ${index} should hold a piece`);
    }
}

/** Places a SoundPiece and a ball that runs into it, so a sound starts playing. */
function startSound(game) {
    game.run(`
        board = new Board(9, 12, 16);
        board.initPieces();
        board.addPieceRowCol(new SoundPiece(Instrument.PIANO), 0, 0);
        balls = [new Ball(8, -1, 0, 1)];
        balls[0].update();
    `);
    const playing = game.loadedSounds.filter(sound => sound.playing);
    assert.strictEqual(playing.length, 1, 'exactly one sound should be playing');
    assert.strictEqual(game.get('particles.length'), 1, 'a particle should have been emitted');
    return playing[0];
}

console.log('Music Factory cleanup acceptance tests\n');

test('normal reset clears balls and particles and stops sounds', (game) => {
    // Run the default board long enough that generators have spawned balls.
    game.run('frameCount = 31;');
    game.tick(1);
    assert.ok(game.get('balls.length') > 0, 'generators should have spawned a ball before reset');

    const sound = startSound(game);

    game.run('resetBoard();');

    assertEmptyScene(game);
    assert.strictEqual(sound.playing, false, 'playing sound should have been stopped');
    assert.ok(sound.stopCount >= 1, 'sound.stop() should have been called');
    assert.strictEqual(game.get('activeSounds.length'), 0, 'no sounds should remain registered');

    // First frame of the new board must not resurrect old balls or particles.
    game.tick(1);
    assertEmptyScene(game);
});

test('reset releases balls from their current piece via onBallLeave', (game) => {
    game.run(`
        board = new Board(9, 12, 16);
        board.initPieces();
        let curve = new CurvePiece(Orientation.UP);
        board.addPieceRowCol(curve, 0, 0);
        let ball = new Ball(8, 8, 1, 0);
        ball.contactedPiece = curve;
        curve.processedBalls.push(ball.id);
        ball.onBallLeaveCalls = 0;
        let originalLeave = curve.onBallLeave.bind(curve);
        curve.onBallLeave = (b) => { b.onBallLeaveCalls++; originalLeave(b); };
        balls = [ball];
        lastCurve = curve;
        lastBall = ball;
    `);

    game.run('resetBoard();');

    assert.strictEqual(game.get('lastBall.onBallLeaveCalls'), 1, 'onBallLeave should fire once per ball');
    assert.strictEqual(game.get('lastCurve.processedBalls.length'), 0, 'piece should drop the departing ball id');
    assert.strictEqual(game.get('lastBall.dead'), true, 'departing ball should be marked dead');
});

test('valid code load leaves a clean board that can spawn new balls', (game) => {
    startSound(game);
    assert.ok(game.get('balls.length') > 0, 'precondition: a ball exists');

    game.run('nextPrompt = "g2";'); // one generator pointing down, rest empty
    game.run('loadBoard();');

    assertEmptyScene(game);
    assert.strictEqual(game.loadedSounds.filter(sound => sound.playing).length, 0,
        'old sound should be stopped');

    // The new generator must be able to feed the new board.
    game.run('frameCount = 31;');
    game.tick(1);
    assert.ok(game.get('balls.length') > 0, 'new board should generate new balls');
});

test('valid code load clears processedBalls on pieces it replaces', (game) => {
    game.run(`
        board = new Board(9, 12, 16);
        board.initPieces();
        let curve = new CurvePiece(Orientation.UP);
        board.addPieceRowCol(curve, 0, 0);
        let ball = new Ball(8, 8, 1, 0);
        ball.contactedPiece = curve;
        curve.processedBalls.push(ball.id);
        balls = [ball];
        oldCurve = curve;
    `);

    game.set('nextPrompt', game.get('Board.defaultBoard'));
    game.run('loadBoard();');

    assert.strictEqual(game.get('oldCurve.processedBalls.length'), 0, 'old piece should have dropped stale ball ids');
    assertEmptyScene(game);
    assertSceneSize(game);
});

test('invalid code falls back to the default board without residue', (game) => {
    game.run('frameCount = 31;');
    game.tick(1);
    const sound = startSound(game);

    game.set('nextPrompt', 'zzzz-not-a-board');
    game.run('loadBoard();');

    assertEmptyScene(game);
    assert.strictEqual(sound.playing, false, 'sound should be stopped');
    assertSceneSize(game);
    assert.strictEqual(game.get('board.representation()'), game.get('Board.defaultBoard'),
        'board should be the default layout');

    game.tick(1);
    assertEmptyScene(game);
});

test('empty or cancelled code falls back to the default board', (game) => {
    for (const value of ['', '   ', null, undefined]) {
        game.run('board = new Board(9, 12, 16);');
        game.set('nextPrompt', value);
        game.run('loadBoard();');
        assertSceneSize(game);
        assert.strictEqual(game.get('board.representation()'), game.get('Board.defaultBoard'),
            `board should be default for prompt value ${JSON.stringify(value)}`);
        assertEmptyScene(game);
    }
});

test('truncated / malformed piece codes are rejected, not half-applied', (game) => {
    game.run(`nextPrompt = ${JSON.stringify('c')};`); // curve without orientation
    game.run('loadBoard();');
    assertSceneSize(game);
    assert.strictEqual(game.get('board.representation()'), game.get('Board.defaultBoard'));

    game.run(`nextPrompt = ${JSON.stringify('s9')};`); // instrument out of range
    game.run('loadBoard();');
    assert.strictEqual(game.get('board.representation()'), game.get('Board.defaultBoard'));
});

test('two rapid consecutive resets do not throw or double-clean', (game) => {
    const sound = startSound(game);

    assert.doesNotThrow(() => game.run('resetBoard(); resetBoard();'));

    assertEmptyScene(game);
    assert.strictEqual(sound.playing, false);
    // Each reset stops the registered sound once; a mid-play sound may also be
    // picked up by the playing sweep, but it must never throw or linger.
    assert.ok(sound.stopCount >= 1 && sound.stopCount <= 2, 'sound should be stopped once per reset at most');
    assert.strictEqual(game.get('activeSounds.length'), 0);

    game.tick(1);
    assertEmptyScene(game);
});

test('a failing piece during leave does not abort the cleanup', (game) => {
    game.run(`
        board = new Board(9, 12, 16);
        board.initPieces();
        let broken = new EmptyPiece();
        broken.onBallLeave = () => { throw new Error('boom'); };
        board.addPieceRowCol(broken, 0, 0);
        let healthy = new EmptyPiece();
        board.addPieceRowCol(healthy, 0, 1);
        healthy.processedBalls = ['stale-id'];
        let ballA = new Ball(8, 8, 0, 0);
        ballA.contactedPiece = broken;
        let ballB = new Ball(24, 8, 0, 0);
        ballB.contactedPiece = healthy;
        balls = [ballA, ballB];
        healthyPiece = healthy;
    `);

    assert.doesNotThrow(() => game.run('resetBoard();'));
    assertEmptyScene(game);
    assert.strictEqual(game.get('healthyPiece.processedBalls.length'), 0, 'other pieces still cleaned up');
});

const failures = results.filter(result => !result.ok);
console.log(`\n${results.length - failures.length}/${results.length} tests passed`);

if (failures.length > 0) {
    process.exitCode = 1;
}
