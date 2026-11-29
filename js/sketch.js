let board;
let balls = [];
let particles = [];
let sounds;
let activeSounds = [];
let mainSpritesheet;
let logoSpritesheet;
let sidebar;

let scaleFactor = 4;
let scaleFactorLastFrame = scaleFactor;
let minScaleFactor = 1;
let maxScaleFactor = 6;


function preload() {

    mainSpritesheet = loadImage('img/spritesheet.png');
    logoSpritesheet = loadImage('img/logo.png');

    setupSprites();
    setupSounds();

    board = new Board(9, 12, 16);
    sidebar = new Sidebar(board.width(), 0, 114, 144);

}


function setup() {

    let canvas = createCanvas((board.width() + sidebar.width) * scaleFactor, (max(board.height(), sidebar.height)) * scaleFactor);
    canvas.parent('main-section');
    let context = canvas.elt.getContext('2d');
    context.imageSmoothingEnabled = false;
    context.mozImageSmoothingEnabled = false;
    context.webkitImageSmoothingEnabled = false;
    context.msImageSmoothingEnabled = false;
    context.imageSmoothingEnabled = false;

    board.initFromRepresentation(Board.defaultBoard);

}


function draw() {

    if (scaleFactor !== scaleFactorLastFrame) {
        resizeCanvas((board.width() + sidebar.width) * scaleFactor, (max(board.height(), sidebar.height)) * scaleFactor);
    }
    scaleFactorLastFrame = scaleFactor;

    background(0);

    for (let piece of board.pieces) {
        piece.update();
        piece.draw();
    }

    for (let ball of balls) {
        ball.update();
        ball.draw();
    }
    balls = balls.filter(ball => !ball.dead);

    for (let particle of particles) {
        particle.update();
        particle.draw();
    }
    particles = particles.filter(particle => particle.lifetime > 0);

    sidebar.draw();

}


function mousePressed() {

    sidebar.onMousePressed();
    if (sidebar.hovered()) {
        return;
    }

    let piece = sidebar.pieceToPlace();
    if (piece) {
        board.addPiece(piece, mouseX / scaleFactor, mouseY / scaleFactor);
    }

}


function resetBoard() {

    clearScene();
    board = new Board(9, 12, 16);

}


/**
 * Removes everything that belongs to the current board: balls, particles and
 * sounds. Both "reset board" and "load board" go through this, so the board
 * can be replaced without ghosts of the previous layout lingering.
 *
 * Balls are taken off their current piece (onBallLeave) before the arrays are
 * cleared, so pieces drop the ids of balls that are about to disappear instead
 * of keeping them in processedBalls.
 */
function clearScene() {

    for (let ball of balls) {
        releaseBall(ball);
    }
    balls = [];

    particles = [];

    clearPieceBookkeeping();
    stopAllSounds();

}


function releaseBall(ball) {

    if (!ball) {
        return;
    }
    try {
        let piece = ball.contactedPiece;
        if (piece && typeof piece.onBallLeave === 'function') {
            piece.onBallLeave(ball);
        }
    } catch (error) {
        // A single failing piece must not abort the rest of the cleanup.
    }
    ball.contactedPiece = null;
    ball.die();

}


function clearPieceBookkeeping() {

    if (!board || !board.pieces) {
        return;
    }
    for (let piece of board.pieces) {
        if (piece && Array.isArray(piece.processedBalls)) {
            piece.processedBalls.length = 0;
        }
    }

}


/**
 * Plays a sound and remembers it, so clearScene() can reliably stop sounds
 * that keep playing after their ball has already left (e.g. SoundPiece).
 */
function playSound(sound) {

    if (!sound) {
        return;
    }
    // Keep the registry bounded: forget sounds that already finished.
    activeSounds = activeSounds.filter(active => soundIsPlaying(active));
    if (!activeSounds.includes(sound)) {
        activeSounds.push(sound);
    }
    if (typeof sound.play === 'function') {
        sound.play();
    }

}


function stopAllSounds() {

    let toStop = activeSounds;
    activeSounds = [];

    // Sweep every loaded file as well: a sound may have been started without
    // playSound() registering it, or may still report itself as playing. Only
    // touch sounds that are actually playing; stopping a stopped file is
    // harmless, but skipping them keeps repeated resets quiet.
    if (sounds) {
        for (let instrument of Object.keys(sounds)) {
            for (let sound of sounds[instrument]) {
                if (!toStop.includes(sound) && soundIsPlaying(sound)) {
                    toStop.push(sound);
                }
            }
        }
    }

    for (let sound of toStop) {
        if (sound && typeof sound.stop === 'function') {
            try {
                sound.stop();
            } catch (error) {
                // Stopping one sound must not prevent stopping the others.
            }
        }
    }

}


function soundIsPlaying(sound) {

    if (!sound) {
        return false;
    }
    if (typeof sound.isPlaying === 'function') {
        return sound.isPlaying();
    }
    return sound.isPlaying === true;

}


function setupSprites() {

    Ball.sprite = new Sprite(mainSpritesheet, 448, 0, 7, 7);
    Piece.backgroundSprite = new Sprite(mainSpritesheet, 256, 0, 16, 16);
    Sidebar.backgroundSprite = new Sprite(mainSpritesheet, 272, 0, 16, 16);
    Sidebar.borderSprite = new Sprite(mainSpritesheet, 288, 0, 16, 16);
    Sidebar.logoSprite = new Sprite(logoSpritesheet, 0, 0, 87, 29);
    PieceButton.inactiveSprite = new Sprite(mainSpritesheet, 304, 0, 22, 22);
    PieceButton.activeSprite = new Sprite(mainSpritesheet, 336, 0, 22, 22);
    CrossJunctionPiece.sprite = new Sprite(mainSpritesheet, 160, 0, 16, 16);
    CurvePiece.sprite = new OrientedSprite({
        [Orientation.UP]: new Sprite(mainSpritesheet, 48, 0, 16, 16),
        [Orientation.RIGHT]: new Sprite(mainSpritesheet, 64, 0, 16, 16),
        [Orientation.DOWN]: new Sprite(mainSpritesheet, 80, 0, 16, 16),
        [Orientation.LEFT]: new Sprite(mainSpritesheet, 32, 0, 16, 16)
    });
    EmptyPiece.sprites = [
        new Sprite(mainSpritesheet, 256, 0, 16, 16),
        new Sprite(mainSpritesheet, 256, 16, 16, 16),
        new Sprite(mainSpritesheet, 256, 32, 16, 16)
    ];
    EndPiece.sprite = new OrientedSprite({
        [Orientation.UP]: new Sprite(mainSpritesheet, 240, 0, 16, 16),
        [Orientation.RIGHT]: new Sprite(mainSpritesheet, 192, 0, 16, 16),
        [Orientation.DOWN]: new Sprite(mainSpritesheet, 208, 0, 16, 16),
        [Orientation.LEFT]: new Sprite(mainSpritesheet, 224, 0, 16, 16)
    });
    GeneratorPiece.sprite = new OrientedSprite({
        [Orientation.UP]: new Sprite(mainSpritesheet, 512, 0, 16, 16),
        [Orientation.RIGHT]: new Sprite(mainSpritesheet, 464, 0, 16, 16),
        [Orientation.DOWN]: new Sprite(mainSpritesheet, 480, 0, 16, 16),
        [Orientation.LEFT]: new Sprite(mainSpritesheet, 496, 0, 16, 16)
    });
    GeneratorPiece.animatedSprite = new OrientedSprite({
        [Orientation.UP]: new AnimatedSprite(mainSpritesheet, 512, 0, 16, 16, 4),
        [Orientation.RIGHT]: new AnimatedSprite(mainSpritesheet, 464, 0, 16, 16, 4),
        [Orientation.DOWN]: new AnimatedSprite(mainSpritesheet, 480, 0, 16, 16, 4),
        [Orientation.LEFT]: new AnimatedSprite(mainSpritesheet, 496, 0, 16, 16, 4)
    });
    JunctionPiece.sprite = new OrientedSprite({
        [Orientation.UP]: new Sprite(mainSpritesheet, 96, 0, 16, 16),
        [Orientation.RIGHT]: new Sprite(mainSpritesheet, 112, 0, 16, 16),
        [Orientation.DOWN]: new Sprite(mainSpritesheet, 128, 0, 16, 16),
        [Orientation.LEFT]: new Sprite(mainSpritesheet, 144, 0, 16, 16)
    });
    SoundPiece.sprites = {
        [Instrument.PIANO]: new Sprite(mainSpritesheet, 528, 0, 16, 16),
        [Instrument.GUITAR]: new Sprite(mainSpritesheet, 544, 0, 16, 16),
        [Instrument.FLUTE]: new Sprite(mainSpritesheet, 560, 0, 16, 16),
        [Instrument.DRUM]: new Sprite(mainSpritesheet, 576, 0, 16, 16),
        [Instrument.DING]: new Sprite(mainSpritesheet, 592, 0, 16, 16),
    };
    StraightPiece.sprite = new OrientedSprite({
        [Orientation.UP]: new Sprite(mainSpritesheet, 16, 0, 16, 16),
        [Orientation.RIGHT]: new Sprite(mainSpritesheet, 0, 0, 16, 16),
        [Orientation.DOWN]: new Sprite(mainSpritesheet, 16, 0, 16, 16),
        [Orientation.LEFT]: new Sprite(mainSpritesheet, 0, 0, 16, 16),
    });

}

function setupSounds() {
    sounds = {
        [Instrument.PIANO]: [1, 2, 3, 4, 5].map(i => loadSound('sound/piano-' + i + '.mp3')),
        [Instrument.GUITAR]: [1, 2, 3, 4, 5].map(i => loadSound('sound/guitar-' + i + '.mp3')),
        [Instrument.FLUTE]: [1, 2, 3, 4, 5].map(i => loadSound('sound/flute-' + i + '.mp3')),
        [Instrument.DRUM]: [loadSound('sound/drum.mp3')],
        [Instrument.DING]: [loadSound('sound/ding.mp3')],
    };
}

function saveBoard() {
    alert('Code:\n' + board.representation() + '\n\nCopy this code to save the board and re-open it later.');
}

function loadBoard() {

    let code = prompt('Enter code:');
    clearScene();

    // Invalid or empty codes fall back to the default layout instead of
    // leaving a half-filled board behind.
    if (!board.initFromRepresentation(code)) {
        if (!board.initFromRepresentation(Board.defaultBoard)) {
            board.initPieces();
        }
    }

}

function zoomIn() {
    scaleFactor = min(scaleFactor + 1, maxScaleFactor);
}

function zoomOut() {
    scaleFactor = max(minScaleFactor, scaleFactor - 1);
}
