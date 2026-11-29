import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioController } from '../js/presentation/AudioController.js';

function createFakeContext() {
    const calls = [];
    const makeParam = () => ({
        value: 1,
        setValueAtTime(value, time) { calls.push(['set', value, time]); },
        exponentialRampToValueAtTime(value, time) { calls.push(['ramp', value, time]); },
        setTargetAtTime(value, time, constant) { calls.push(['target', value, time, constant]); },
        cancelScheduledValues(time) { calls.push(['cancel', time]); }
    });
    const oscillators = [];
    const context = {
        state: 'suspended', currentTime: 1, destination: {},
        createGain() { return { gain: makeParam(), connect() {} }; },
        createOscillator() {
            const oscillator = {
                type: '', frequency: makeParam(), connect() {}, onended: null,
                start(time) { calls.push(['start', time]); },
                stop(time) { calls.push(['stop', time]); }
            };
            oscillators.push(oscillator);
            return oscillator;
        },
        async resume() { this.state = 'running'; },
        async close() { this.state = 'closed'; }
    };
    return { context, calls, oscillators, get createdCount() { return oscillators.length; } };
}

test('audio context is created lazily and resumes only when unlocked', async () => {
    let creations = 0;
    const fake = createFakeContext();
    const audio = new AudioController({ contextFactory: () => { creations++; return fake.context; } });
    assert.equal(creations, 0);
    assert.equal(audio.play('growth'), false);
    assert.equal(await audio.unlock(), true);
    assert.equal(creations, 1);
    assert.equal(fake.context.state, 'running');
    assert.equal(audio.play('growth'), true);
    assert.ok(fake.calls.some(call => call[0] === 'start'));
});

test('mute and zero volume suppress playback without disabling the controller', async () => {
    const fake = createFakeContext();
    const audio = new AudioController({ contextFactory: () => fake.context });
    await audio.unlock();
    audio.setMuted(true);
    assert.equal(audio.play('turn'), false);
    audio.setMuted(false);
    audio.setVolume(0);
    assert.equal(audio.play('turn'), false);
    audio.setVolume(0.6);
    assert.equal(audio.play('turn'), true);
});

test('unsupported audio and invalid sound names fail silently', async () => {
    const audio = new AudioController({ contextFactory: () => null });
    assert.equal(await audio.unlock(), false);
    assert.equal(audio.play('not-a-sound'), false);
    assert.equal(audio.play('growth'), false);
});

test('volume is clamped and destroy prevents future playback', async () => {
    const fake = createFakeContext();
    const audio = new AudioController({ contextFactory: () => fake.context });
    await audio.unlock();
    audio.setVolume(4);
    assert.equal(audio.volume, 1);
    audio.destroy();
    assert.equal(audio.play('victory'), false);
});

test('play after destroy never creates oscillators and stays inert', async () => {
    const fake = createFakeContext();
    const audio = new AudioController({ contextFactory: () => fake.context });
    await audio.unlock();
    assert.equal(audio.play('combat'), true);
    const createdBefore = fake.createdCount;
    assert.ok(createdBefore > 0);
    audio.destroy();
    assert.equal(audio.play('combat'), false);
    assert.equal(audio.play('destroy'), false);
    assert.equal(fake.createdCount, createdBefore);
    assert.equal(audio.activeVoices.size, 0);
});

test('stopAll stops every voice and clears scheduled envelope and gain automation', async () => {
    const fake = createFakeContext();
    const audio = new AudioController({ contextFactory: () => fake.context });
    await audio.unlock();
    assert.equal(audio.play('combat'), true);
    const voiceCount = audio.activeVoices.size;
    assert.ok(voiceCount > 0);
    const createdCount = fake.createdCount;
    audio.stopAll();
    // Every created oscillator was stopped and the voice registry is empty.
    assert.equal(fake.createdCount, createdCount);
    assert.equal(audio.activeVoices.size, 0);
    assert.ok(fake.calls.filter(call => call[0] === 'stop').length >= createdCount);
    // Envelope and master-gain schedules were cancelled, not just the oscillators stopped.
    assert.ok(fake.calls.some(call => call[0] === 'cancel'));
    // A second stopAll on an empty controller is a harmless no-op.
    assert.doesNotThrow(() => audio.stopAll());
});

test('new playback after stopAll creates fresh independent voices', async () => {
    const fake = createFakeContext();
    const audio = new AudioController({ contextFactory: () => fake.context });
    await audio.unlock();
    audio.play('combat'); // combat preset has two notes -> two voices
    assert.equal(audio.activeVoices.size, 2);
    audio.stopAll();
    assert.equal(audio.activeVoices.size, 0);
    assert.equal(audio.play('freeze'), true); // freeze preset also has two notes
    assert.equal(audio.activeVoices.size, 2);
    audio.stopAll();
    assert.equal(audio.activeVoices.size, 0);
});

test('naturally ended voices remove themselves from the active registry', async () => {
    const fake = createFakeContext();
    const audio = new AudioController({ contextFactory: () => fake.context });
    await audio.unlock();
    audio.play('turn');
    assert.equal(audio.activeVoices.size, 1);
    const [voice] = audio.activeVoices;
    voice.oscillator.onended();
    assert.equal(audio.activeVoices.size, 0);
});
