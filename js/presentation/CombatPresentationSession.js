/**
 * Maps a combat event outcome to the sound cue played when the combat
 * presentation settles. Every animated combat always starts with the shared
 * 'combat' cue; the outcome cue distinguishes destruction from freezing.
 */
export function getCombatOutcomeSoundName(outcome) {
    if (outcome === 'branch-cut') return 'freeze';
    if (outcome === 'tree-destroyed' || outcome === 'branch-destroyed') return 'destroy';
    // Defensive fallback for externally constructed legacy events.
    return 'destroy';
}

/**
 * One complete, cancellable combat presentation session.
 *
 * A session bundles the animation task, its sound cues and the mutable combat
 * render state behind a single token. Once the session is cancelled (a new
 * combat starts, the presentation is paused/cancelled, the match is replaced
 * or the controller is destroyed), stale animation callbacks become inert:
 * they can no longer touch the current combat state or fire the external
 * completion callback, and every sound the session started is released.
 */
export class CombatPresentationSession {
    constructor({ event, animationController, audio = null, render = () => {}, onComplete = () => {} } = {}) {
        if (!event || !Array.isArray(event.affectedNodes)) {
            throw new TypeError('Combat presentation requires a complete combat event');
        }
        this.event = event;
        this.animations = animationController;
        this.audio = audio;
        this.render = render;
        this.externalComplete = onComplete;
        this.combatState = { type: 'combat', event, progress: 0 };
        this.released = false;
        this.finishCancelling = false;
        this.completionFired = false;
        this.soundNames = [];
    }

    get isActive() {
        // During a finish-cancel the animation re-enters these callbacks
        // synchronously; the session stays live until that forced final frame
        // has been processed, then teardown flips `released`.
        return !this.released || this.finishCancelling;
    }

    start({ duration }) {
        // The shared attack cue accompanies the first animation frame; the
        // outcome-specific cue is reserved for natural completion.
        this.#playSound('combat');
        this.animations.play({
            duration,
            onUpdate: progress => {
                if (!this.isActive) return;
                this.combatState.progress = progress;
                this.render();
            },
            onComplete: () => {
                if (!this.isActive) return;
                this.#finalize({ playOutcome: true });
            }
        });
        return this;
    }

    /**
     * Releases the session.
     * - finish=false (default): hard cancel — no final frame, no external
     *   completion, all started sounds are stopped immediately.
     * - finish=true: the animation is driven to its final frame exactly once
     *   and the external completion fires once; sounds are still released and
     *   no extra outcome cue is scheduled during the forced completion.
     * Repeated calls are idempotent and return false after the first release.
     */
    cancel({ finish = false } = {}) {
        if (this.released) return false;
        this.finishCancelling = Boolean(finish);
        this.animations.cancel({ finish });
        // animations.cancel({finish:true}) re-enters this session's callbacks
        // synchronously; if that already finalized the session, stop here.
        if (this.released) return true;
        // Hard cancel: release every sound this session started without firing
        // the external completion callback.
        this.#teardown({ releaseAudio: true });
        return true;
    }

    #finalize({ playOutcome }) {
        if (this.released) return;
        if (playOutcome && !this.finishCancelling) {
            this.#playSound(getCombatOutcomeSoundName(this.event.outcome));
        }
        const completionFired = this.completionFired;
        // Natural completion lets the short outcome cue ring out; a forced
        // finish-cancel still releases the started sounds immediately.
        this.#teardown({ releaseAudio: this.finishCancelling });
        if (!completionFired) {
            this.completionFired = true;
            this.externalComplete();
        }
    }

    #teardown({ releaseAudio }) {
        if (this.released) return;
        this.released = true;
        this.combatState = null;
        if (releaseAudio) this.#releaseSounds();
        else this.soundNames = [];
        this.render();
    }

    #playSound(name) {
        if (!this.audio || typeof this.audio.play !== 'function') return;
        let started = false;
        try {
            started = Boolean(this.audio.play(name));
        } catch {
            started = false;
        }
        if (started) this.soundNames.push(name);
    }

    #releaseSounds() {
        if (!this.audio || this.soundNames.length === 0) return;
        this.soundNames = [];
        try {
            this.audio.stopAll?.();
        } catch {
            /* Audio release must never break presentation teardown. */
        }
    }
}
