import test from 'node:test';
import assert from 'node:assert/strict';
import { PresentationController } from '../js/presentation/PresentationController.js';
import { AnimationController } from '../js/presentation/AnimationController.js';
import { CombatPresentationSession, getCombatOutcomeSoundName } from '../js/presentation/CombatPresentationSession.js';

function frameHarness() {
    let id = 0;
    const callbacks = new Map();
    return {
        requestFrame(cb) { const key = ++id; callbacks.set(key, cb); return key; },
        cancelFrame(key) { callbacks.delete(key); },
        step(timestamp) {
            const batch = [...callbacks.values()];
            callbacks.clear();
            batch.forEach(cb => cb(timestamp));
        },
        get pending() { return callbacks.size; }
    };
}

function fakeAudio() {
    const played = [];
    const state = { stopCount: 0 };
    return {
        played,
        get stopCount() { return state.stopCount; },
        play(name) { played.push(name); return true; },
        // Retains history so tests can assert which cues were started; the
        // production controller tracks live voices in its own registry.
        stopAll() { state.stopCount++; }
    };
}

const combatEvent = (outcome = 'tree-destroyed') => ({
    type: 'combat',
    outcome,
    affectedNodes: [{ id: 1 }, { id: 2 }]
});

test('outcome maps to destroy/freeze sound cues', () => {
    assert.equal(getCombatOutcomeSoundName('tree-destroyed'), 'destroy');
    assert.equal(getCombatOutcomeSoundName('branch-destroyed'), 'destroy');
    assert.equal(getCombatOutcomeSoundName('branch-cut'), 'freeze');
    assert.equal(getCombatOutcomeSoundName(undefined), 'destroy');
});

test('playCombat starts the combat cue and the outcome cue only on natural completion', () => {
    const frames = frameHarness();
    const animations = new AnimationController({ requestFrame: frames.requestFrame, cancelFrame: frames.cancelFrame });
    const audio = fakeAudio();
    const presentation = new PresentationController({ animationController: animations, audio });
    let completed = 0;
    presentation.playCombat({ event: combatEvent('tree-destroyed'), duration: 100, onComplete: () => completed++ });
    assert.deepEqual(audio.played, ['combat']);
    frames.step(0);
    frames.step(100);
    assert.deepEqual(audio.played, ['combat', 'destroy']);
    assert.equal(completed, 1);
    assert.equal(presentation.isRunning, false);
    assert.equal(presentation.combatState, null);
});

test('freeze outcome plays the freeze cue when the animation settles', () => {
    const frames = frameHarness();
    const animations = new AnimationController({ requestFrame: frames.requestFrame, cancelFrame: frames.cancelFrame });
    const audio = fakeAudio();
    const presentation = new PresentationController({ animationController: animations, audio });
    presentation.playCombat({ event: combatEvent('branch-cut'), duration: 100 });
    frames.step(0);
    frames.step(100);
    assert.deepEqual(audio.played, ['combat', 'freeze']);
});

test('cancelled session stops its sounds and stale callbacks cannot mutate combat state', () => {
    const frames = frameHarness();
    const animations = new AnimationController({ requestFrame: frames.requestFrame, cancelFrame: frames.cancelFrame });
    const audio = fakeAudio();
    const presentation = new PresentationController({ animationController: animations, audio });
    let completed = 0;
    presentation.playCombat({ event: combatEvent(), duration: 100, onComplete: () => completed++ });
    frames.step(0);
    assert.equal(presentation.combatState.progress, 0);
    assert.equal(presentation.cancel(), true);
    assert.equal(audio.stopCount, 1);
    assert.equal(presentation.combatState, null);
    assert.equal(presentation.isRunning, false);
    // Late frames from the cancelled task must not resurrect state or fire completion.
    frames.step(500);
    frames.step(1000);
    assert.equal(presentation.combatState, null);
    assert.equal(completed, 0);
    assert.deepEqual(audio.played, ['combat']); // no destroy cue after cancel
});

test('replay: a new combat after cancel owns fresh state and isolated sounds', () => {
    const frames = frameHarness();
    const animations = new AnimationController({ requestFrame: frames.requestFrame, cancelFrame: frames.cancelFrame });
    const audio = fakeAudio();
    const presentation = new PresentationController({ animationController: animations, audio });
    presentation.playCombat({ event: combatEvent('tree-destroyed'), duration: 100, onComplete: () => assert.fail('old session must not complete') });
    frames.step(0);
    presentation.cancel();
    assert.equal(audio.stopCount, 1);

    let secondCompleted = 0;
    presentation.playCombat({ event: combatEvent('branch-cut'), duration: 100, onComplete: () => secondCompleted++ });
    assert.equal(presentation.isRunning, true);
    assert.equal(presentation.combatState.progress, 0);
    // Old pending frame must not touch the new session.
    frames.step(10);
    frames.step(110);
    // Both sessions started their own combat cue; only the second reached its outcome.
    assert.deepEqual(audio.played, ['combat', 'combat', 'freeze']);
    assert.equal(secondCompleted, 1);
    assert.equal(presentation.combatState, null);
    assert.equal(presentation.isRunning, false);
});

test('starting a new combat releases the previous session automatically', () => {
    const frames = frameHarness();
    const animations = new AnimationController({ requestFrame: frames.requestFrame, cancelFrame: frames.cancelFrame });
    const audio = fakeAudio();
    const presentation = new PresentationController({ animationController: animations, audio });
    let firstCompleted = 0;
    presentation.playCombat({ event: combatEvent(), duration: 100, onComplete: () => firstCompleted++ });
    presentation.playCombat({ event: combatEvent(), duration: 100, onComplete: () => firstCompleted++ });
    assert.equal(audio.stopCount, 1);
    assert.equal(firstCompleted, 0);
    frames.step(0);
    frames.step(100);
    assert.equal(firstCompleted, 1); // only the second session completes
});

test('pause-style cancel releases the session and isRunning becomes false', () => {
    const frames = frameHarness();
    const animations = new AnimationController({ requestFrame: frames.requestFrame, cancelFrame: frames.cancelFrame });
    const audio = fakeAudio();
    const presentation = new PresentationController({ animationController: animations, audio });
    presentation.playCombat({ event: combatEvent(), duration: 100 });
    frames.step(0);
    assert.equal(presentation.isRunning, true);
    // Simulate the pause button releasing the in-flight presentation.
    presentation.cancel();
    assert.equal(presentation.isRunning, false);
    assert.equal(presentation.combatSession, null);
    assert.equal(audio.stopCount, 1);
    frames.step(1000);
    assert.equal(presentation.isRunning, false);
});

test('cancel is idempotent: repeated cancels release only once', () => {
    const frames = frameHarness();
    const animations = new AnimationController({ requestFrame: frames.requestFrame, cancelFrame: frames.cancelFrame });
    const audio = fakeAudio();
    const presentation = new PresentationController({ animationController: animations, audio });
    let completed = 0;
    presentation.playCombat({ event: combatEvent(), duration: 100, onComplete: () => completed++ });
    assert.equal(presentation.cancel(), true);
    assert.equal(presentation.cancel(), false);
    assert.equal(presentation.cancel({ finish: true }), false);
    assert.equal(audio.stopCount, 1);
    assert.equal(completed, 0);
    assert.equal(presentation.isRunning, false);
});

test('cancel with finish completes exactly once and still releases sounds', () => {
    const frames = frameHarness();
    const animations = new AnimationController({ requestFrame: frames.requestFrame, cancelFrame: frames.cancelFrame });
    const audio = fakeAudio();
    const presentation = new PresentationController({ animationController: animations, audio });
    const progress = [];
    let completed = 0;
    presentation.playCombat({
        event: combatEvent('branch-cut'),
        duration: 100,
        onComplete: () => completed++
    });
    presentation.combatSession.combatState; // state exists before finish
    frames.step(0);
    presentation.animations.active && progress.push('running');
    presentation.cancel({ finish: true });
    assert.equal(completed, 1);
    assert.equal(presentation.combatState, null);
    assert.equal(presentation.combatSession, null);
    assert.equal(presentation.isRunning, false);
    // Sounds were released; the forced completion does not add the freeze cue.
    assert.equal(audio.stopCount, 1);
    assert.deepEqual(audio.played, ['combat']);
    // A second cancel cannot fire completion again.
    presentation.cancel({ finish: true });
    assert.equal(completed, 1);
    frames.step(500);
    assert.equal(completed, 1);
});

test('stale session callbacks are ignored after the controller moves on', () => {
    // Even if an injected animation invokes an old onComplete late, the session
    // token guards the external callback and combat state.
    let captured;
    const animations = {
        isRunning: false,
        play(options) { captured = options; this.isRunning = true; },
        cancel() { this.isRunning = false; }
    };
    const audio = fakeAudio();
    const presentation = new PresentationController({ animationController: animations, audio });
    let completed = 0;
    presentation.playCombat({ event: combatEvent(), duration: 100, onComplete: () => completed++ });
    const firstOptions = captured;
    presentation.cancel();
    assert.equal(presentation.combatState, null);
    // Late stale callbacks from the replaced animation task.
    assert.doesNotThrow(() => firstOptions.onUpdate(0.9));
    assert.doesNotThrow(() => firstOptions.onComplete());
    assert.equal(presentation.combatState, null);
    assert.equal(completed, 0);
});

test('destroy ends the active session and prevents further playback', () => {
    const frames = frameHarness();
    const animations = new AnimationController({ requestFrame: frames.requestFrame, cancelFrame: frames.cancelFrame });
    const audio = fakeAudio();
    const presentation = new PresentationController({ animationController: animations, audio });
    presentation.playCombat({ event: combatEvent(), duration: 100 });
    presentation.destroy();
    assert.equal(presentation.isRunning, false);
    assert.equal(presentation.combatState, null);
    assert.equal(audio.stopCount, 1);
    const session = presentation.playCombat({ event: combatEvent(), duration: 100 });
    assert.equal(session, null);
    assert.equal(presentation.combatState, null);
});

test('presentation without an audio controller still runs combat sessions', () => {
    const frames = frameHarness();
    const animations = new AnimationController({ requestFrame: frames.requestFrame, cancelFrame: frames.cancelFrame });
    const presentation = new PresentationController({ animationController: animations });
    let completed = 0;
    assert.doesNotThrow(() => presentation.playCombat({ event: combatEvent(), duration: 100, onComplete: () => completed++ }));
    frames.step(0);
    assert.doesNotThrow(() => presentation.cancel());
    assert.equal(completed, 0);
    assert.equal(presentation.isRunning, false);
});

test('session directly rejects incomplete combat events', () => {
    const frames = frameHarness();
    const animations = new AnimationController({ requestFrame: frames.requestFrame, cancelFrame: frames.cancelFrame });
    assert.throws(
        () => new CombatPresentationSession({ event: {}, animationController: animations }),
        /complete combat event/
    );
});
