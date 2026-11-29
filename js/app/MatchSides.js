const SIDES = Object.freeze(['red', 'blue']);
const DIFFICULTIES = new Set(['beginner', 'easy', 'medium', 'advanced', 'hard', 'expert']);

export function normalizeMatchConfig(config) {
    if (!config || typeof config !== 'object') throw new TypeError('Invalid match configuration');
    let players = config.players;
    if (!players && ['pvp', 'pve'].includes(config.mode)) {
        const playerSide = config.playerSide === 'blue' ? 'blue' : 'red';
        const aiSide = config.mode === 'pve' ? (playerSide === 'red' ? 'blue' : 'red') : null;
        players = Object.fromEntries(SIDES.map(side => [side, {
            control: side === aiSide ? 'ai' : 'human',
            difficulty: side === aiSide ? config.difficulty : null
        }]));
    }
    if (!players || typeof players !== 'object') throw new TypeError('Invalid player configuration');
    const normalized = {};
    for (const side of SIDES) {
        const player = players[side];
        if (!player || !['human', 'ai'].includes(player.control) ||
            (player.control === 'ai' && !DIFFICULTIES.has(player.difficulty)) ||
            (player.control === 'human' && player.difficulty != null)) {
            throw new TypeError(`Invalid ${side} player configuration`);
        }
        normalized[side] = Object.freeze({
            control: player.control,
            difficulty: player.control === 'ai' ? player.difficulty : null
        });
    }
    return Object.freeze({ players: Object.freeze(normalized) });
}

export function isAIControlled(config, side) {
    if (!SIDES.includes(side)) throw new TypeError('Invalid player side');
    return normalizeMatchConfig(config).players[side].control === 'ai';
}

export function getAIConfig(config, side) {
    const normalized = normalizeMatchConfig(config);
    if (!SIDES.includes(side) || normalized.players[side].control !== 'ai') return null;
    return normalized.players[side];
}

export function getAISides(config) {
    const normalized = normalizeMatchConfig(config);
    return SIDES.filter(side => normalized.players[side].control === 'ai');
}

export function getMatchMode(config) {
    const aiCount = getAISides(config).length;
    return aiCount === 0 ? 'pvp' : aiCount === 2 ? 'ai-vs-ai' : 'pve';
}

/** Legacy helper retained for old integrations and historical tests. */
export function getAISide(mode, playerSide = 'red') {
    if (!['pvp', 'pve'].includes(mode) || !SIDES.includes(playerSide)) {
        throw new TypeError('Invalid match sides');
    }
    if (mode === 'pvp') return null;
    return playerSide === 'red' ? 'blue' : 'red';
}
