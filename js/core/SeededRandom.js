// Deterministic 32-bit linear congruential PRNG shared by map and opening setup.
export const MAX_SEED = 0xffffffff;

export function normalizeSeed(value) {
    if (!Number.isInteger(value) || value < 0 || value > MAX_SEED) {
        throw new TypeError(`Seed must be an integer between 0 and ${MAX_SEED}`);
    }
    return value >>> 0;
}

export function createRandom(seed) {
    let state = normalizeSeed(seed);
    return () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 0x100000000;
    };
}

export function createRandomSeed() {
    if (globalThis.crypto?.getRandomValues) {
        const values = new Uint32Array(1);
        globalThis.crypto.getRandomValues(values);
        return values[0];
    }
    return Math.floor(Math.random() * 0x100000000) >>> 0;
}
