class Board {

    static defaultBoard = '_____________g2___c3_______t2___t0_______s0__s1j1j2j2s3j2g3__'
        + '___t0c1xj0s4t0____g1t1j0j2c0__t0_______t0___________g0__________________';

    rows;
    cols;
    cellSize;
    pieces;

    constructor(rows, cols, cellSize) {
        this.rows = rows;
        this.cols = cols;
        this.cellSize = cellSize;
        this.pieces = [];
        this.initPieces();
    }

    initPieces() {
        this.pieces = [];
        for (let row = 0; row < this.rows; row++) {
            for (let col = 0; col < this.cols; col++) {
                this.addPieceRowCol(new EmptyPiece(), row, col);
            }
        }
    }

    width() {
        return this.cols * this.cellSize;
    }

    height() {
        return this.rows * this.cellSize;
    }

    addPiece(piece, x, y) {
        let row = int(y / this.cellSize);
        let col = int(x / this.cellSize);
        if (row < this.rows && col < this.cols) {
            this.addPieceRowCol(piece, row, col);
        }
    }

    addPieceRowCol(piece, row, col) {
        this.pieces[row * this.cols + col] = piece;
        piece.pos.x = col * this.cellSize;
        piece.pos.y = row * this.cellSize;
    }

    pieceAt(x, y) {
        let row = int(y / this.cellSize);
        let col = int(x / this.cellSize);
        return this.pieces[row * this.cols + col];
    }

    representation() {
        let repr = '';
        for (let row = 0; row < this.rows; row++) {
            for (let col = 0; col < this.cols; col++) {
                let piece = this.pieces[row * this.cols + col];
                repr += piece.constructor.code + (piece.instrument ?? piece.orientation ?? '');
            }
        }
        return repr;
    }

    /**
     * Replaces the board's pieces with the layout described by repr.
     *
     * The representation is parsed into a temporary list first, so a malformed
     * code can never leave the board half-filled: on failure the current
     * layout is kept untouched and false is returned.
     */
    initFromRepresentation(repr) {
        let pieces;
        try {
            pieces = Board.parseRepresentation(repr, this.rows, this.cols);
        } catch (error) {
            pieces = null;
        }

        if (!pieces) {
            return false;
        }

        this.pieces = pieces;
        this.positionPieces();
        return true;
    }

    positionPieces() {
        for (let row = 0; row < this.rows; row++) {
            for (let col = 0; col < this.cols; col++) {
                let piece = this.pieces[row * this.cols + col];
                piece.pos.x = col * this.cellSize;
                piece.pos.y = row * this.cellSize;
            }
        }
    }

    static parseRepresentation(repr, rows, cols) {
        if (typeof repr !== 'string' || repr.trim() === '') {
            return null;
        }

        let pieces = [];
        let i = 0;
        let cellCount = rows * cols;

        for (let cell = 0; cell < cellCount; cell++) {
            let char = repr[i];
            let piece;

            switch (char) {
                case undefined:
                    // A shorter code simply leaves the remaining cells empty.
                    piece = new EmptyPiece();
                    break;
                case EmptyPiece.code:
                    piece = new EmptyPiece();
                    i++;
                    break;
                case CrossJunctionPiece.code:
                    piece = new CrossJunctionPiece();
                    i++;
                    break;
                case CurvePiece.code:
                    let curveOrientation = Board.parseDigit(repr[i + 1], 0, 3);
                    if (curveOrientation === null) {
                        return null;
                    }
                    piece = new CurvePiece(curveOrientation);
                    i += 2;
                    break;
                case EndPiece.code:
                    let endOrientation = Board.parseDigit(repr[i + 1], 0, 3);
                    if (endOrientation === null) {
                        return null;
                    }
                    piece = new EndPiece(endOrientation);
                    i += 2;
                    break;
                case GeneratorPiece.code:
                    let generatorOrientation = Board.parseDigit(repr[i + 1], 0, 3);
                    if (generatorOrientation === null) {
                        return null;
                    }
                    piece = new GeneratorPiece(generatorOrientation);
                    i += 2;
                    break;
                case JunctionPiece.code:
                    let junctionOrientation = Board.parseDigit(repr[i + 1], 0, 3);
                    if (junctionOrientation === null) {
                        return null;
                    }
                    piece = new JunctionPiece(junctionOrientation);
                    i += 2;
                    break;
                case StraightPiece.code:
                    let straightOrientation = Board.parseDigit(repr[i + 1], 0, 3);
                    if (straightOrientation === null) {
                        return null;
                    }
                    piece = new StraightPiece(straightOrientation);
                    i += 2;
                    break;
                case SoundPiece.code:
                    let instrument = Board.parseDigit(repr[i + 1], 0, 4);
                    if (instrument === null) {
                        return null;
                    }
                    piece = new SoundPiece(instrument);
                    i += 2;
                    break;
                default:
                    return null;
            }

            pieces.push(piece);
        }

        return pieces;
    }

    static parseDigit(char, min, max) {
        if (typeof char !== 'string' || !/^[0-9]$/.test(char)) {
            return null;
        }
        let value = Number(char);
        if (value < min || value > max) {
            return null;
        }
        return value;
    }

}
