'use strict';

/**
 * Minimal p5.js stand-in used by the headless acceptance tests.
 *
 * It loads the real game scripts from js/ into a single VM context and exposes
 * just enough of the p5 runtime (vectors, random, images, sounds, canvas) for
 * the game logic to run without a browser.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.resolve(__dirname, '..');
const SCRIPT_ORDER = [
    'js/enum/Instrument.js',
    'js/enum/Orientation.js',
    'js/Sprite/Sprite.js',
    'js/Sprite/AnimatedSprite.js',
    'js/Sprite/OrientedSprite.js',
    'js/Sprite/SyncedAnimatedSprite.js',
    'js/Ball.js',
    'js/Particle.js',
    'js/Piece/Piece.js',
    'js/Piece/EmptyPiece.js',
    'js/Piece/StraightPiece.js',
    'js/Piece/CurvePiece.js',
    'js/Piece/EndPiece.js',
    'js/Piece/JunctionPiece.js',
    'js/Piece/CrossJunctionPiece.js',
    'js/Piece/GeneratorPiece.js',
    'js/Piece/SoundPiece.js',
    'js/Button/Button.js',
    'js/Button/PieceButton.js',
    'js/Button/ToolbarButton.js',
    'js/Board.js',
    'js/Sidebar.js',
    'js/sketch.js'
];

class FakeVector {
    constructor(x = 0, y = 0) {
        this.x = x;
        this.y = y;
    }

    add(other) {
        this.x += other.x;
        this.y += other.y;
        return this;
    }

    copy() {
        return new FakeVector(this.x, this.y);
    }

    set(x, y) {
        this.x = x;
        this.y = y;
        return this;
    }

    mult(factor) {
        this.x *= factor;
        this.y *= factor;
        return this;
    }
}

class FakeSound {
    constructor(file) {
        this.file = file;
        this.playing = false;
        this.playCount = 0;
        this.stopCount = 0;
    }

    play() {
        this.playing = true;
        this.playCount++;
        return this;
    }

    stop() {
        this.playing = false;
        this.stopCount++;
        return this;
    }

    isPlaying() {
        return this.playing;
    }
}

class FakeImage {
    constructor(label) {
        this.label = label;
    }
}

function createHarness(options = {}) {
    const logs = {
        imageCalls: [],
        cursorCalls: [],
        backgroundCalls: 0,
        alerts: [],
        prompts: []
    };

    const loadedSounds = [];
    const env = {
        instrument: 0,
        // Deterministic randomness keeps tests reproducible.
        random: (value) => {
            if (Array.isArray(value)) {
                return value[0];
            }
            if (typeof value === 'object' && value !== null) {
                return value;
            }
            if (typeof value === 'number') {
                return 0;
            }
            return 0;
        },
        int: (value) => Math.trunc(Number(value) || 0),
        trim: (value) => String(value ?? '').trim(),
        max: Math.max,
        min: Math.min,
        abs: Math.abs,
        floor: Math.floor,
        round: Math.round,
        createVector: (x, y) => new FakeVector(x, y),
        loadImage: (file) => new FakeImage(file),
        loadSound: (file) => {
            const sound = new FakeSound(file);
            loadedSounds.push(sound);
            return sound;
        },
        createCanvas: () => ({
            parent() {},
            elt: { getContext: () => ({}) }
        }),
        resizeCanvas: () => {},
        background: () => { logs.backgroundCalls++; },
        image: (sprite, ...args) => { logs.imageCalls.push({ sprite, args }); },
        cursor: (mode) => { logs.cursorCalls.push(mode); },
        tint: () => {},
        noTint: () => {},
        alert: (message) => { logs.alerts.push(message); },
        prompt: (message) => {
            logs.prompts.push(message);
            const value = env.nextPrompt;
            if (typeof value === 'function') {
                return value(message);
            }
            return value === undefined ? null : value;
        },
        HAND: 'hand',
        draw: () => {}
    };

    env.frameCount = 0;
    env.mouseX = 0;
    env.mouseY = 0;
    env.scaleFactor = 4;

    const context = vm.createContext(env);

    for (const relativePath of SCRIPT_ORDER) {
        const file = path.join(REPO_ROOT, relativePath);
        const source = fs.readFileSync(file, 'utf8');
        vm.runInContext(source, context, { filename: file });
    }

    // Bring the game up the way index.html/p5 would.
    vm.runInContext('preload(); setup();', context);

    return {
        context,
        env,
        logs,
        loadedSounds,
        run: (code) => vm.runInContext(code, context),
        get: (expression) => vm.runInContext(expression, context),
        set: (expression, value) => {
            context[expression] = value;
        },
        tick: (frames = 1) => {
            // Mirror p5's draw loop: bump frameCount, then draw().
            for (let i = 0; i < frames; i++) {
                vm.runInContext('frameCount++; draw();', context, { filename: 'p5-loop.js' });
            }
        },
        click: (x, y) => {
            env.mouseX = x;
            env.mouseY = y;
            vm.runInContext('mousePressed();', context);
        }
    };
}

module.exports = {
    createHarness,
    FakeSound,
    FakeVector,
    FakeImage,
    REPO_ROOT
};
