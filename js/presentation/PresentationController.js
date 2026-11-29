import { AnimationController } from './AnimationController.js';
import { GROWTH_ANIMATION_DURATION_MS, getCombatAnimationDurationMs } from './AnimationDurations.js';
import { CombatPresentationSession } from './CombatPresentationSession.js';

export class PresentationController {
    constructor({
        render = () => {},
        animationController = new AnimationController(),
        audio = null
    } = {}) {
        this.render = render;
        this.animations = animationController;
        this.audio = audio;
        this.animationState = null;
        this.combatState = null;
        this.combatSession = null;
        this.destroyed = false;
    }

    playCombat({
        event,
        duration = getCombatAnimationDurationMs(event?.affectedNodes?.length ?? 0),
        onComplete = () => {}
    }) {
        if (this.destroyed) return null;
        // Starting a new combat presentation releases the previous session:
        // stale animation callbacks and sounds can never leak into the new one.
        this.cancel();
        const session = new CombatPresentationSession({
            event,
            animationController: this.animations,
            audio: this.audio,
            render: this.render,
            onComplete: () => {
                // The session only invokes this once, and only when it was
                // allowed to finish (natural completion or cancel({finish})).
                // A hard-cancelled or superseded session never reaches here.
                this.combatSession = null;
                this.combatState = null;
                onComplete();
            }
        });
        this.combatSession = session;
        this.combatState = session.combatState;
        session.start({ duration });
        return session;
    }

    playGrowth({ node, parent, duration = GROWTH_ANIMATION_DURATION_MS, onComplete = () => {} }) {
        if (this.destroyed) return;
        if (!node || !parent || ![node.x, node.y, parent.x, parent.y].every(Number.isFinite)) {
            throw new TypeError('Growth animation requires valid node and parent snapshots');
        }
        this.cancel();
        this.animationState = {
            type: 'growth', nodeId: node.id, parentId: parent.id,
            node: { ...node }, parent: { ...parent }, progress: 0
        };
        this.animations.play({
            duration,
            onUpdate: progress => { if (this.animationState) { this.animationState.progress = progress; this.render(); } },
            onComplete: () => { this.animationState = null; this.render(); onComplete(); }
        });
    }

    /**
     * Cancels every active presentation. Combat sessions are released as a
     * whole: their animation stops, their sounds are stopped and their render
     * state plus external completion callback are detached. Idempotent.
     */
    cancel({ finish = false } = {}) {
        const hadCombat = this.combatSession !== null;
        if (hadCombat) {
            const session = this.combatSession;
            this.combatState = null;
            // Keep the session attached while it runs its finish-cancel re-entry
            // so isRunning remains truthful; detach it once it has settled.
            session.cancel({ finish });
            this.combatSession = null;
        }
        const hadGrowth = this.animationState !== null;
        if (hadGrowth) this.animationState = null;
        this.animations.cancel({ finish });
        if (!hadCombat && hadGrowth) this.render();
        return hadCombat || hadGrowth;
    }

    get isRunning() {
        if (this.combatSession !== null) return this.combatSession.isActive;
        if (this.animationState !== null) return true;
        return this.animations.isRunning;
    }

    destroy() {
        this.cancel();
        this.destroyed = true;
        this.combatSession = null;
        this.combatState = null;
        this.animationState = null;
    }
}
