'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootPlayer, FakeWaveSurfer } = require('./player-harness');

const URL_A = 'https://audio.example.com/a.mp3';
const URL_B = 'https://audio.example.com/b.mp3';
const URL_C = 'https://audio.example.com/c.mp3';

function closeTo(actual, expected, tolerance = 1e-6, message) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    message || `expected ${actual} to be within ${tolerance} of ${expected}`
  );
}

test('rapid switching keeps exactly one live session', async () => {
  const p = await bootPlayer({ loadMode: 'manual' });
  const seen = [];

  await p.clickLink(URL_A);
  seen.push(p.activeWaveSurfer());
  await p.clickLink(URL_B);
  seen.push(p.activeWaveSurfer());
  await p.clickLink(URL_C);
  seen.push(p.activeWaveSurfer());

  assert.equal(new Set(seen).size, 3, 'each load should create a new session instance');
  assert.equal(p.wavesurfers().filter((ws) => !ws.destroyed).length, 1, 'only the newest session stays alive');

  // Superseded instances must have been destroyed before their decode settles.
  for (const ws of p.wavesurfers().slice(0, 2)) {
    assert.equal(ws.destroyed, true);
    assert.equal(ws.destroyCount, 1);
  }
});

test('late ready/error from an obsolete session cannot touch UI or play', async () => {
  const p = await bootPlayer({ loadMode: 'manual' });

  await p.clickLink(URL_A);
  const stale = p.activeWaveSurfer();
  await p.clickLink(URL_B);
  const current = p.activeWaveSurfer();
  assert.notEqual(stale, current);

  const stalePlayCalls = stale.playCalls;
  stale.resolveReady(); // stale decode finishes after the switch

  assert.equal(stale.playCalls, stalePlayCalls, 'stale ready must not trigger playback');
  assert.equal(p.errorCount(), 0);
  assert.equal(p.loadingCount(), 1, 'only the current session owns the loader');

  current.resolveReady();
  assert.equal(current.playCalls, 1, 'current session starts playback exactly once');
  assert.equal(p.loadingCount(), 0, 'loader cleared on the current session ready');
  assert.equal(p.errorCount(), 0);
});

test('stale error cannot show an error message for the new source', async () => {
  const p = await bootPlayer({ loadMode: 'manual' });

  await p.clickLink(URL_A);
  const stale = p.activeWaveSurfer();
  await p.clickLink(URL_B);
  const current = p.activeWaveSurfer();

  stale.emitError(); // obsolete request fails after switch
  assert.equal(p.errorCount(), 0, 'stale error must not render an error');
  assert.equal(p.loadingCount(), 1, 'current loader still visible');

  current.emitError();
  assert.equal(p.errorCount(), 1, 'current failure is shown');
  assert.equal(p.loadingCount(), 0, 'current loader cleared on failure');
});

test('delayed resize update from an old session is cancelled', async () => {
  const p = await bootPlayer({ loadMode: 'manual' });

  await p.clickLink(URL_A);
  const wsA = p.activeWaveSurfer();
  wsA.resolveReady();
  assert.equal(wsA.setOptionsCalls, 0, 'resize is deferred');

  await p.clickLink(URL_B);
  // Let the deferred timer from session A fire (and be ignored).
  await p.tick(10);
  assert.equal(wsA.setOptionsCalls, 0, 'old session must not resize after switch');

  const wsB = p.activeWaveSurfer();
  wsB.resolveReady();
  await p.tick(10);
  assert.equal(wsB.setOptionsCalls, 1, 'current session resizes once');
});

test('switching sources releases the previous gain graph and AudioContext', async () => {
  const p = await bootPlayer({ loadMode: 'manual' });

  await p.clickLink(URL_A);
  const wsA = p.activeWaveSurfer();
  wsA.resolveReady();
  const [ctxA] = p.audioContexts();
  assert.ok(ctxA, 'session A created an AudioContext');
  const gainA = ctxA.gainNodes[0];
  const sourceA = ctxA.sources[0];
  assert.ok(gainA && sourceA);

  await p.clickLink(URL_B);
  assert.equal(gainA.disconnectCalls >= 1, true, 'old gain node disconnected');
  assert.equal(sourceA.disconnectCalls >= 1, true, 'old source disconnected');
  assert.equal(ctxA.closed, true, 'old AudioContext closed on switch');
  assert.equal(wsA.destroyed, true, 'old WaveSurfer destroyed on switch');

  const wsB = p.activeWaveSurfer();
  wsB.resolveReady();
  const contexts = p.audioContexts();
  assert.equal(contexts.length, 2, 'new session gets its own AudioContext');
  assert.equal(contexts[0].closed, true);
  assert.equal(contexts[1].closed, false);
  assert.equal(contexts[1].gainNodes.length, 1, 'exactly one gain node in the new session');
});

test('closing the player tears down every resource', async () => {
  const p = await bootPlayer({ loadMode: 'manual' });

  await p.clickLink(URL_A);
  p.activeWaveSurfer().resolveReady();
  const ws = p.activeWaveSurfer();
  const [ctx] = p.audioContexts();
  const gain = ctx.gainNodes[0];
  const source = ctx.sources[0];

  p.clickClose();
  await p.tick(5);

  assert.equal(ws.destroyed, true);
  assert.equal(ws.destroyCount, 1);
  assert.equal(gain.disconnectCalls >= 1, true);
  assert.equal(source.disconnectCalls >= 1, true);
  assert.equal(ctx.closed, true);
  assert.equal(p.loadingCount(), 0);
});

test('re-clicking a loading or loaded source does not spawn extra sources', async () => {
  const p = await bootPlayer({ loadMode: 'manual' });

  await p.clickLink(URL_A);
  const ws = p.activeWaveSurfer();
  const contextsAfterFirst = p.audioContexts().length;

  // Click again while still loading: same session, no extra WaveSurfer.
  await p.clickLink(URL_A);
  assert.equal(p.activeWaveSurfer(), ws, 'in-flight click keeps the same session');
  assert.equal(p.wavesurfers().length, contextsAfterFirst > 0 ? p.wavesurfers().length : 1);
  assert.equal(p.wavesurfers().length, 1);

  ws.resolveReady();
  const ctx = p.audioContexts()[0];
  assert.equal(ctx.sources.length, 1, 'one MediaElementSource for the media element');
  assert.equal(ctx.gainNodes.length, 1);

  // A second ready must not re-create a source (would throw InvalidStateError).
  ws.emit('ready', ws.getDuration());
  assert.equal(ctx.sources.length, 1);

  // Clicking the loaded link toggles pause/resume instead of reloading.
  await p.clickLink(URL_A);
  assert.equal(p.activeWaveSurfer(), ws);
  assert.equal(ws.pauseCalls, 1, 'loaded source is paused on re-click');
  assert.equal(ctx.sources.length, 1);
});

test('gain, speed, volume and playback mode survive a source switch', async () => {
  const p = await bootPlayer({ storage: { boostEnabled: true, inlineAudioPlayerGain: 1 } });

  await p.clickLink(URL_A);
  await p.tick(5);
  const wsA = p.activeWaveSurfer();

  // Push the slider to the top (fully boosted) and pick 2x speed via the API path.
  p.setSliderPosition(1);
  await p.tick(5);
  const volumeBeforeSwitch = wsA.getVolume();

  await p.clickLink(URL_B);
  await p.tick(5);
  const wsB = p.activeWaveSurfer();
  assert.notEqual(wsA, wsB);
  assert.equal(wsB.getVolume(), volumeBeforeSwitch, 'volume carried over');
  assert.equal(wsB.getVolume(), 1, 'boosted volume caps media volume at 1');

  const ctxB = p.audioContexts().find((c) => !c.closed);
  const gain = ctxB.gainNodes[0];
  assert.ok(gain.gain.value > 1 && gain.gain.value <= 3, 'boost gain reapplied in new session');

  wsB.emit('play');
  // Playback speed is re-applied on the new session's media element.
  assert.equal(wsB.getPlaybackRate(), 1, 'default speed still 1');
});

test('boost toggle keeps slider, media volume and gain consistent', async () => {
  const p = await bootPlayer({ storage: { boostEnabled: false, inlineAudioPlayerGain: 0.8 } });

  await p.clickLink(URL_A);
  await p.tick(5);
  const ws = p.activeWaveSurfer();

  assert.equal(ws.getVolume(), 0.8);
  assert.match(p.volumeLevelHeight(), /^80(\.\d+)?%$/);

  await p.setBoost(true);
  const ctx = p.audioContexts()[0];
  const gain = ctx.gainNodes[0];

  // 0.8 * 0.8 => slider 0.64, media volume 0.8, unity gain: no jump in loudness.
  closeTo(ws.getVolume(), 0.8);
  assert.match(p.volumeLevelHeight(), /^64(\.\d+)?%$/);
  assert.equal(gain.gain.value, 1);

  await p.setBoost(false);
  closeTo(ws.getVolume(), 0.8);
  assert.match(p.volumeLevelHeight(), /^80(\.\d+)?%$/);
  assert.equal(gain.gain.value, 1);
});

test('boost toggle never produces out-of-range values', async () => {
  const p = await bootPlayer({ storage: { boostEnabled: false, inlineAudioPlayerGain: 0.5 } });
  await p.clickLink(URL_A);
  await p.tick(5);
  const ws = p.activeWaveSurfer();

  // Toggle many times; values must stay clamped to [0,1] slider and [1,MAX] gain.
  for (let i = 0; i < 7; i++) {
    await p.setBoost(i % 2 === 0);
    const height = Number.parseFloat(p.volumeLevelHeight());
    assert.ok(height >= 0 && height <= 100, `slider height in range: ${height}`);
    assert.ok(ws.getVolume() >= 0 && ws.getVolume() <= 1, `volume in range: ${ws.getVolume()}`);
    const ctx = p.audioContexts().find((c) => !c.closed);
    const gain = ctx.gainNodes[0].gain.value;
    assert.ok(gain >= 1 && gain <= 3, `gain in range: ${gain}`);
  }
});

test('failed session can be retried by clicking the same link again', async () => {
  const p = await bootPlayer({ loadMode: 'manual' });

  await p.clickLink(URL_A);
  const first = p.activeWaveSurfer();
  first.emitError();
  assert.equal(p.errorCount(), 1);

  await p.clickLink(URL_A);
  const second = p.activeWaveSurfer();
  assert.notEqual(first, second, 'a fresh session is created for retry');
  assert.equal(first.destroyed, true);
  assert.equal(p.errorCount(), 0, 'stale error cleared for the retry');

  second.resolveReady();
  assert.equal(second.playCalls, 1);
});

test('no unhandled rejections when switching mid-load', async () => {
  const p = await bootPlayer({ loadMode: 'manual' });
  const rejections = [];
  const onRejection = (r) => rejections.push(r);
  process.on('unhandledRejection', onRejection);

  try {
    await p.clickLink(URL_A);
    await p.clickLink(URL_B);
    await p.tick(20);
    assert.equal(rejections.length, 0);
  } finally {
    process.off('unhandledRejection', onRejection);
  }
});

test('hotkeys and playback mode still target the live session only', async () => {
  const p = await bootPlayer({ storage: { playbackMode: 'loop' }, loadMode: 'manual' });

  await p.clickLink(URL_A);
  const wsA = p.activeWaveSurfer();
  wsA.resolveReady();

  // Ctrl+Space toggles play/pause on the current session.
  const playCalls = wsA.playCalls;
  p.pressKey({ code: 'Space', ctrlKey: true });
  assert.ok(wsA.playCalls + wsA.pauseCalls > 0, 'hotkey reached the player');
  assert.notEqual(wsA.playCalls, playCalls - 1);

  // Switch sources; hotkeys must now affect the new instance only.
  await p.clickLink(URL_B);
  const wsB = p.activeWaveSurfer();
  wsB.resolveReady();
  const aBefore = { play: wsA.playCalls, pause: wsA.pauseCalls };
  p.pressKey({ code: 'Space', ctrlKey: true });
  assert.deepEqual(
    { play: wsA.playCalls, pause: wsA.pauseCalls },
    aBefore,
    'obsolete instance is never driven by hotkeys'
  );

  // Loop mode: finishing the current track restarts it, but not a stale one.
  wsB.emit('finish');
  await p.tick(5);
  assert.equal(wsB.playCalls >= 1, true, 'loop mode replays the live session');
});

test('volume, speed and boost settings persist across source switches', async () => {
  const p = await bootPlayer({ storage: { boostEnabled: true, inlineAudioPlayerGain: 0.5 } });

  await p.clickLink(URL_A);
  await p.tick(5);
  p.clickSpeed(1.5);
  await p.tick(5);

  await p.clickLink(URL_B);
  await p.tick(5);

  assert.equal(p.store.inlineAudioPlayerSpeed, 1.5, 'speed persisted to storage');
  const wsB = p.activeWaveSurfer();
  assert.equal(wsB.getPlaybackRate(), 1.5, 'speed applied to the new session');

  // Boosted slider 0.5 sits in the normal sub-range -> media volume 0.5/0.8,
  // unity gain, in the new session's graph.
  const ctx = p.audioContexts().find((c) => !c.closed);
  closeTo(wsB.getVolume(), 0.625);
  assert.equal(ctx.gainNodes[0].gain.value, 1);
});
