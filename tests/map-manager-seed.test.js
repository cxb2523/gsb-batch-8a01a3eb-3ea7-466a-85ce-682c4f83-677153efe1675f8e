import test from 'node:test';
import assert from 'node:assert/strict';
import { MapManager } from '../js/core/MapManager.js';
import { createRandom } from '../js/core/SeededRandom.js';

function generate(seed, areaCount) {
    const manager = new MapManager(1800, 1200);
    manager.generateMap(areaCount, 6, createRandom(seed));
    return {
        seeds: manager.seeds,
        adjacency: manager.adjacency,
        portals: manager.portals,
        areas: manager.areas
    };
}

test('same map seed and area count reproduce identical Voronoi maps', () => {
    const first = generate(20261129, 40);
    const second = generate(20261129, 40);
    assert.deepEqual(second.seeds, first.seeds);
    assert.deepEqual(second.adjacency, first.adjacency);
    assert.deepEqual(second.portals, first.portals);
    assert.equal(first.areas.length, 40);
});

test('different map seeds produce different Voronoi sites', () => {
    assert.notDeepEqual(generate(1001, 40).seeds, generate(1002, 40).seeds);
});

test('map generation respects configurable area counts', () => {
    for (const count of [20, 50, 100]) {
        assert.equal(generate(42, count).areas.length, count);
    }
});
