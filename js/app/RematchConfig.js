import { normalizeMatchConfig } from './MatchSides.js';

/** Create a fresh immutable player configuration for a rematch. */
export function createRematchConfig(previous) {
    try {
        return normalizeMatchConfig(previous);
    } catch {
        throw new TypeError('Cannot rematch from an invalid match configuration');
    }
}
