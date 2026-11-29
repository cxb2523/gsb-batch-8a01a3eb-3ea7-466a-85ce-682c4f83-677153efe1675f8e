'use strict';

/**
 * Browser smoke test over the Chrome DevTools Protocol.
 *
 * Verifies the real p5 runtime (canvas, p5.sound, script order from
 * index.html) accepts the cleanup changes and that reset/load behave in a
 * browser, not just in the Node stub.
 *
 * Usage: node test/browser-check.cjs <cdp-port>
 */

const port = process.argv[2] || '9331';

async function main() {
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = targets.find(target => target.type === 'page' && target.url.includes('index.html'));
    if (!page) {
        throw new Error('no index.html page target found');
    }

    const socket = new WebSocket(page.webSocketDebuggerUrl);
    const pending = new Map();
    let nextId = 1;
    const consoleMessages = [];

    socket.addEventListener('message', event => {
        const message = JSON.parse(event.data);
        if (message.id && pending.has(message.id)) {
            pending.get(message.id)(message);
            pending.delete(message.id);
        } else if (message.method === 'Runtime.consoleAPICalled') {
            consoleMessages.push(message.params.args.map(arg => arg.value ?? arg.description).join(' '));
        } else if (message.method === 'Runtime.exceptionThrown') {
            consoleMessages.push('EXCEPTION: ' + JSON.stringify(message.params.exceptionDetails.text));
        }
    });

    await new Promise((resolve, reject) => {
        socket.addEventListener('open', resolve, { once: true });
        socket.addEventListener('error', reject, { once: true });
    });

    function send(method, params = {}) {
        const id = nextId++;
        socket.send(JSON.stringify({ id, method, params }));
        return new Promise(resolve => pending.set(id, resolve));
    }

    async function evaluate(expression) {
        const response = await send('Runtime.evaluate', {
            expression,
            returnByValue: true,
            awaitPromise: true
        });
        if (response.result && response.result.exceptionDetails) {
            throw new Error(response.result.exceptionDetails.exception?.description
                || response.result.exceptionDetails.text);
        }
        return response.result.result.value;
    }

    await send('Runtime.enable');
    await send('Page.enable');

    // Wait for p5 to boot (CDN scripts load over the network).
    const deadline = Date.now() + 30000;
    let ready = false;
    while (Date.now() < deadline) {
        ready = await evaluate('typeof board !== "undefined" && !!board && typeof getAudioContext === "function"');
        if (ready) break;
        await new Promise(resolve => setTimeout(resolve, 500));
    }
    if (!ready) {
        const p5 = await evaluate('typeof window.p5');
        throw new Error('game did not boot; typeof p5 = ' + p5);
    }

    const report = {};

    // Let the default board run so generators spawn balls and smoke.
    await evaluate('for (let i = 0; i < 200; i++) { frameCount++; draw(); }');
    report.beforeBalls = await evaluate('balls.length');
    report.beforeParticles = await evaluate('particles.length');

    // Start a SoundPiece sound the same way the game does, then reset.
    await evaluate(`
        board = new Board(9, 12, 16);
        board.initPieces();
        board.addPieceRowCol(new SoundPiece(Instrument.PIANO), 0, 0);
        balls = [new Ball(8, -1, 0, 1)];
        balls[0].update();
        playingBefore = sounds[Instrument.PIANO].filter(s => s.isPlaying()).length;
    `);
    report.soundsPlayingBeforeReset = await evaluate('sounds[Instrument.PIANO].filter(s => s.isPlaying()).length');

    await evaluate('resetBoard();');
    report.afterResetBalls = await evaluate('balls.length');
    report.afterResetParticles = await evaluate('particles.length');
    report.soundsPlayingAfterReset = await evaluate('sounds[Instrument.PIANO].filter(s => s.isPlaying()).length');
    report.activeSoundsAfterReset = await evaluate('activeSounds.length');

    // One frame of the new board should not show last game's balls/particles.
    await evaluate('frameCount++; draw();');
    report.firstFrameBalls = await evaluate('balls.length');
    report.firstFrameParticles = await evaluate('particles.length');

    // Load a valid code: generator pointing down.
    await evaluate('window.prompt = () => "g2"; loadBoard();');
    report.afterLoadBalls = await evaluate('balls.length');
    report.afterLoadParticles = await evaluate('particles.length');
    report.afterLoadPieceCount = await evaluate('board.pieces.length');

    // Advance two generator cycles; new balls must appear on the new board.
    await evaluate('for (let i = 0; i < 3; i++) { frameCount = 32 * (i + 1) - 1; frameCount++; draw(); }');
    report.newBoardSpawnedBalls = await evaluate('balls.length');

    // Load an invalid code: must fall back to default with no residue.
    await evaluate('window.prompt = () => "%%%bad%%%"; loadBoard();');
    report.afterInvalidLoadBalls = await evaluate('balls.length');
    report.afterInvalidLoadParticles = await evaluate('particles.length');
    report.afterInvalidLoadIsDefault = await evaluate('board.representation() === Board.defaultBoard');

    // Two rapid resets must not throw.
    report.rapidResetError = await evaluate(`
        (() => { try { resetBoard(); resetBoard(); return null; } catch (e) { return String(e); } })()
    `);
    report.afterRapidResetBalls = await evaluate('balls.length');

    // Draw a few frames: must not throw.
    report.drawError = await evaluate(`
        (() => { try { for (let i = 0; i < 30; i++) { frameCount++; draw(); } return null; }
                 catch (e) { return String(e); } })()
    `);

    report.exceptions = consoleMessages.filter(line => line.startsWith('EXCEPTION'));
    report.consoleErrors = consoleMessages.filter(line => /error/i.test(line) && !line.startsWith('EXCEPTION'));

    console.log(JSON.stringify(report, null, 2));
    socket.close();
}

main().catch(error => {
    console.error('browser check failed:', error && error.stack || error);
    process.exitCode = 1;
});
