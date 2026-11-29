// Headless acceptance tests for the SoundEngine ambient / mute / scene lifecycle.
// Runs on plain Node with a mock Web Audio API — no browser required:
//   node tests/sound-engine.test.mjs
import assert from 'node:assert/strict';
import { SoundEngine } from '../src/audio/SoundEngine.js';

// ── Mock Web Audio API ───────────────────────────────────────────────────────
const registry = {
  loopingSources: [],   // buffer sources that looped and were started
  sources: [],          // every buffer source created
  oscillators: [],
};

class Param {
  constructor(value = 0) { this.value = value; this.target = value; }
  setValueAtTime(v) { this.value = v; this.target = v; return this; }
  linearRampToValueAtTime(v) { this.value = v; this.target = v; return this; }
  exponentialRampToValueAtTime(v) { this.value = v; this.target = v; return this; }
  cancelScheduledValues() { return this; }
  setTargetAtTime(v) { this.value = v; this.target = v; return this; }
}

class Node {
  constructor(ctx) { this.ctx = ctx; this.outputs = []; }
  connect(dst) { this.outputs.push(dst); return dst; }
  disconnect() { this.outputs.length = 0; }
}

class GainNode extends Node {
  constructor(ctx) { super(ctx); this.gain = new Param(1); }
}

class OscillatorNode extends Node {
  constructor(ctx) {
    super(ctx);
    this.type = 'sine';
    this.frequency = new Param(440);
    this.started = false;
    this.stopped = false;
    registry.oscillators.push(this);
  }
  start() { this.started = true; }
  stop() { this.stopped = true; }
}

class BufferSourceNode extends Node {
  constructor(ctx) {
    super(ctx);
    this.buffer = null;
    this.loop = false;
    this.started = false;
    this.stopped = false;
    registry.sources.push(this);
  }
  start() { this.started = true; }
  stop() { this.stopped = true; }
}

class BiquadFilterNode extends Node {
  constructor(ctx) {
    super(ctx);
    this.type = 'lowpass';
    this.frequency = new Param(350);
    this.Q = new Param(1);
  }
}

class MockAudioContext {
  constructor() {
    this.state = 'running';
    this.currentTime = 0;
    this.sampleRate = 8000;
    this.destination = new Node(this);
  }
  createGain() { return new GainNode(this); }
  createOscillator() { return new OscillatorNode(this); }
  createBufferSource() { return new BufferSourceNode(this); }
  createBiquadFilter() { return new BiquadFilterNode(this); }
  createBuffer(_ch, len) {
    return { getChannelData: () => new Float32Array(len) };
  }
  resume() { this.state = 'running'; return Promise.resolve(); }
}

globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  AudioContext: MockAudioContext,
};

function resetRegistry() {
  registry.loopingSources.length = 0;
  registry.sources.length = 0;
  registry.oscillators.length = 0;
}

const liveLoops = () =>
  registry.sources.filter(s => s.loop && s.started && !s.stopped).length;

function makeEngine() {
  resetRegistry();
  const engine = new SoundEngine();
  // Simulate the first user gesture (creating the AudioContext).
  engine._onFirstGesture();
  return engine;
}

const wait = ms => new Promise(res => setTimeout(res, ms));
const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push(['PASS', name]);
  } catch (err) {
    results.push(['FAIL', name, err.message]);
  }
}

// ── 1. playAmbient / stopAmbient are idempotent ──────────────────────────────
await test('playAmbient is idempotent (one loop after repeated calls)', () => {
  const engine = makeEngine();
  engine.playAmbient();
  engine.playAmbient();
  engine.playAmbient();
  assert.equal(liveLoops(), 1, 'expected exactly one looping source');
});

await test('stopAmbient is idempotent and leaves zero loops', () => {
  const engine = makeEngine();
  engine.playAmbient();
  engine.stopAmbient();
  engine.stopAmbient();
  assert.equal(liveLoops(), 0);
});

await test('play → stop → play yields a single fresh loop', () => {
  const engine = makeEngine();
  engine.playAmbient();
  engine.stopAmbient();
  engine.playAmbient();
  assert.equal(liveLoops(), 1);
});

// ── 2. Mute / unmute ─────────────────────────────────────────────────────────
await test('mute stops the bed immediately; unmute restores exactly one', () => {
  const engine = makeEngine();
  engine.playAmbient();
  assert.equal(liveLoops(), 1);

  engine.setMuted(true);
  assert.equal(liveLoops(), 0, 'mute must stop the bed');
  assert.equal(engine._pendingSounds.length, 0, 'mute clears pending queue');

  engine.setMuted(false);
  assert.equal(liveLoops(), 1, 'unmute restores one bed');
  engine.setMuted(true);
  engine.setMuted(false);
  assert.equal(liveLoops(), 1, 'repeated toggles never stack beds');
});

await test('mute silences the master gate for already-playing one-shots', () => {
  const engine = makeEngine();
  engine.play('vote');
  assert.ok(engine._master, 'master node exists');
  engine.setMuted(true);
  assert.equal(engine._master.gain.value, 0);
  engine.setMuted(false);
  assert.equal(engine._master.gain.value, 1);
});

await test('scene without ambient stays silent after unmute', () => {
  const engine = makeEngine();
  engine.playAmbient();
  engine.setScene('gameover');          // settlement screen: no bed
  assert.equal(liveLoops(), 0);
  engine.setMuted(true);
  engine.setMuted(false);
  assert.equal(liveLoops(), 0, 'unmute must not resurrect a scene that wants none');
  engine.setScene('village');
  assert.equal(liveLoops(), 1);
});

// ── 3. Scene lifecycle ───────────────────────────────────────────────────────
await test('lobby → village → lobby keeps exactly one bed across scenes', () => {
  const engine = makeEngine();
  engine.setScene('lobby');
  assert.equal(liveLoops(), 1);

  engine.setScene('village');           // entering the village — bed continues
  assert.equal(liveLoops(), 1);

  engine.setScene('village');           // repeated entry — still one
  assert.equal(liveLoops(), 1);

  engine.setScene('lobby');             // exit to lobby
  assert.equal(liveLoops(), 1);

  engine.setScene('gameover');          // settlement
  assert.equal(liveLoops(), 0);

  engine.setScene('lobby');             // play again → back to lobby
  assert.equal(liveLoops(), 1);
});

await test('re-entering the village cannot stack a second bed', () => {
  const engine = makeEngine();
  engine.setScene('lobby');
  for (let i = 0; i < 5; i++) {
    engine.setScene('village');
    engine.setScene('lobby');
  }
  assert.equal(liveLoops(), 1, 'only one bed may ever be live');
});

await test('repeated playAmbient while in the village never stacks', () => {
  const engine = makeEngine();
  engine.setScene('village');
  engine.playAmbient();
  engine.playAmbient();
  assert.equal(liveLoops(), 1);
  // A scene that forbids ambient stays silent even if a caller asks for it.
  engine.setScene('gameover');
  engine.playAmbient();
  engine.playAmbient();
  assert.equal(liveLoops(), 0);
});

// ── 4. Pre-gesture intent ────────────────────────────────────────────────────
await test('ambient requested before the gesture starts once on unlock', () => {
  resetRegistry();
  const engine = new SoundEngine();     // no gesture, no AudioContext
  engine.setScene('lobby');
  engine.playAmbient();
  assert.equal(engine.ctx, null);
  assert.equal(registry.sources.length, 0, 'nothing can play before gesture');

  engine._onFirstGesture();
  assert.equal(liveLoops(), 1, 'exactly one bed after the gesture');

  engine._onFirstGesture();             // duplicate gesture call
  assert.equal(liveLoops(), 1, 'gesture must not double-start the bed');
});

await test('pre-gesture request muted then unmuted still starts only once', () => {
  resetRegistry();
  const engine = new SoundEngine();
  engine.setScene('lobby');
  engine.playAmbient();
  engine.setMuted(true);

  engine._onFirstGesture();
  assert.equal(liveLoops(), 0, 'muted gesture stays silent');

  engine.setMuted(false);
  assert.equal(liveLoops(), 1);
  engine._onFirstGesture();
  assert.equal(liveLoops(), 1);
});

await test('pre-gesture request survives a mute/unmute cycle', () => {
  resetRegistry();
  const engine = new SoundEngine();
  engine.setScene('lobby');             // scene wants ambient
  engine.playAmbient();
  engine.setMuted(true);
  engine.setMuted(false);               // never gestured yet
  assert.equal(registry.sources.length, 0, 'still cannot play before the gesture');
  assert.equal(engine._ambientWanted, true, 'intent preserved');

  engine._onFirstGesture();
  assert.equal(liveLoops(), 1, 'starts exactly once after the gesture');
});

// ── 5. Delayed cues die on mute / scene switch ──────────────────────────────
const chirps = () => registry.oscillators.filter(o => o.started && !o.stopped
  && o.frequency.target >= 2000).length;

await test('day-break bird chirp never fires after mute', async () => {
  const engine = makeEngine();
  engine.play('dayBreak');
  engine.setMuted(true);                // muted during the delayed chirp
  await wait(1000);
  assert.equal(chirps(), 0, 'chirp must be cancelled by mute');
  engine.setMuted(false);
});

await test('day-break bird chirp never fires after a scene switch', async () => {
  const engine = makeEngine();
  engine.setScene('village');
  engine.play('dayBreak');
  engine.setScene('gameover');          // scene changes before 800ms
  await wait(1000);
  assert.equal(chirps(), 0, 'chirp must be cancelled by scene switch');
});

await test('night owl hoot never fires after mute', async () => {
  const engine = makeEngine();
  const before = registry.oscillators.length;
  engine.play('nightFall');
  engine.setMuted(true);
  await wait(900);
  // Owl hoot oscillates ~300/260 Hz — none may start after the mute.
  const owls = registry.oscillators.slice(before)
    .filter(o => o.started && o.frequency.target <= 320 && o.frequency.target >= 250);
  assert.equal(owls.length, 0, 'owl hoot must be cancelled by mute');
  engine.setMuted(false);
});

await test('queued one-shot before gesture is dropped by mute', async () => {
  resetRegistry();
  const engine = new SoundEngine();
  engine.play('vote');                  // queued: no AudioContext yet
  assert.equal(engine._pendingSounds.length, 1);
  engine.setMuted(true);
  assert.equal(engine._pendingSounds.length, 0, 'mute clears the queue');
  engine._onFirstGesture();
  await wait(20);
  assert.equal(registry.oscillators.length, 0, 'nothing may play after mute');
});

// ── Report ──────────────────────────────────────────────────────────────────
let failed = 0;
for (const [status, name, msg] of results) {
  if (status === 'FAIL') { failed++; console.log(`FAIL  ${name}\n      ${msg}`); }
  else console.log(`PASS  ${name}`);
}
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
