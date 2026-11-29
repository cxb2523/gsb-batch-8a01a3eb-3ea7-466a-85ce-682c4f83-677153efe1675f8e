import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { SpatialGrid, TILE_TYPES } from '@autopolis/core';
import { TileRenderer } from '../TileRenderer';

function rendererWith(grid: SpatialGrid): { scene: THREE.Scene; tiles: TileRenderer } {
  const scene = new THREE.Scene();
  const tiles = new TileRenderer(scene, document.createElement('canvas'), grid);
  return { scene, tiles };
}

function waterIndicesOf(grid: SpatialGrid): number[] {
  const out: number[] = [];
  grid.forEach((x, y, type) => {
    if (type === TILE_TYPES.WATER) out.push(grid.index(x, y));
  });
  return out;
}

/** The visible terrain surface (the mesh that carries authoritative tile IDs). */
function terrainOf(tiles: TileRenderer): THREE.Mesh {
  const mesh = tiles as unknown as { terrainMesh: THREE.Mesh | null };
  return mesh.terrainMesh!;
}

function coverage(size: number, value = 0): number[] {
  return Array.from({ length: size }, () => value);
}

describe('TileRenderer incremental patch — water surface', () => {
  it('keeps the water instances in lockstep with the grid across consecutive deltas', () => {
    const grid = new SpatialGrid(5, 5);
    grid.set(1, 1, TILE_TYPES.WATER);
    grid.set(2, 1, TILE_TYPES.WATER);
    const { tiles } = rendererWith(grid);

    expect(tiles.waterSurfaceMesh!.count).toBe(2);
    expect(tiles.waterIndices).toEqual(waterIndicesOf(grid));

    // 1. A water tile appears.
    grid.set(0, 0, TILE_TYPES.WATER);
    tiles.patchTiles(grid, [grid.index(0, 0)]);
    expect(tiles.waterSurfaceMesh!.count).toBe(3);
    expect(tiles.waterIndices).toEqual(waterIndicesOf(grid));

    // 2. A water tile becomes land.
    grid.set(1, 1, TILE_TYPES.GRASS);
    tiles.patchTiles(grid, [grid.index(1, 1)]);
    expect(tiles.waterSurfaceMesh!.count).toBe(2);
    expect(tiles.waterIndices).toEqual(waterIndicesOf(grid));

    // 3. One water tile appears and one disappears in the same batch, plus
    //    a land tile changes to a different land type.
    grid.set(2, 1, TILE_TYPES.GRASS);
    grid.set(4, 4, TILE_TYPES.WATER);
    grid.set(3, 3, TILE_TYPES.ROAD);
    tiles.patchTiles(grid, [grid.index(2, 1), grid.index(4, 4), grid.index(3, 3)]);
    expect(tiles.waterSurfaceMesh!.count).toBe(2);
    expect(tiles.waterIndices).toEqual(waterIndicesOf(grid));

    // 4. A delta that touches no water keeps the same surface mesh.
    const surface = tiles.waterSurfaceMesh;
    grid.set(0, 4, TILE_TYPES.FOREST);
    tiles.patchTiles(grid, [grid.index(0, 4)]);
    expect(tiles.waterSurfaceMesh).toBe(surface);
    expect(tiles.waterSurfaceMesh!.count).toBe(waterIndicesOf(grid).length);
  });

  it('rebuilds the water surface only when the water set actually changed', () => {
    const grid = new SpatialGrid(4, 4);
    grid.set(1, 1, TILE_TYPES.WATER);
    const { scene, tiles } = rendererWith(grid);
    const before = tiles.waterSurfaceMesh;

    // Land-only delta: same mesh, still in the scene.
    grid.set(3, 3, TILE_TYPES.ROAD);
    tiles.patchTiles(grid, [grid.index(3, 3)]);
    expect(tiles.waterSurfaceMesh).toBe(before);
    expect(scene.children.filter((c) => c === before)).toHaveLength(1);

    // Water delta: a new mesh replaces it.
    grid.set(0, 0, TILE_TYPES.WATER);
    tiles.patchTiles(grid, [grid.index(0, 0)]);
    expect(tiles.waterSurfaceMesh).not.toBe(before);
    expect(scene.children).not.toContain(before);
  });

  it('disposes the replaced water geometry and material', () => {
    const grid = new SpatialGrid(3, 3);
    grid.set(1, 1, TILE_TYPES.WATER);
    const { scene, tiles } = rendererWith(grid);
    const old = tiles.waterSurfaceMesh!;
    const geometrySpy = vi.spyOn(old.geometry, 'dispose');
    const materialSpy = vi.spyOn(old.material as THREE.Material, 'dispose');

    grid.set(0, 0, TILE_TYPES.WATER);
    tiles.patchTiles(grid, [grid.index(0, 0)]);

    expect(tiles.waterSurfaceMesh).not.toBe(old);
    expect(geometrySpy).toHaveBeenCalledTimes(1);
    expect(materialSpy).toHaveBeenCalledTimes(1);
    expect(scene.children).not.toContain(old);
    expect(scene.children).toContain(tiles.waterSurfaceMesh);
  });
});

describe('TileRenderer incremental patch — coverage overlay', () => {
  it('refreshes an active overlay with the coverage passed to the same patch', () => {
    const grid = new SpatialGrid(3, 3);
    const { scene, tiles } = rendererWith(grid);
    const idx = grid.index(1, 1);
    tiles.setOverlay('power', { power: coverage(9, 0), water: coverage(9, 0) });
    const oldOverlay = tiles.overlayMesh!;

    grid.set(1, 1, TILE_TYPES.POWER_PLANT);
    const power = coverage(9, 0);
    power[idx] = 1;
    tiles.patchTiles(grid, [idx], { power, water: coverage(9, 0) });

    const overlay = tiles.overlayMesh!;
    expect(overlay).not.toBe(oldOverlay);
    expect(scene.children).not.toContain(oldOverlay);
    expect(scene.children).toContain(overlay);

    const geometry = overlay.geometry;
    const ids = geometry.userData.tileIndices as number[];
    const positions = geometry.attributes.position as THREE.BufferAttribute;
    const colors = geometry.attributes.color as THREE.BufferAttribute;
    const expected = new THREE.Color(0.9 - 0.7, 0.15 + 0.6, 0.2 - 0.08);
    let checked = 0;
    for (let i = 0; i < positions.count; i++) {
      if (ids[Math.floor(i / 3)] !== idx) continue;
      expect(colors.getX(i)).toBeCloseTo(expected.r, 5);
      expect(colors.getY(i)).toBeCloseTo(expected.g, 5);
      expect(colors.getZ(i)).toBeCloseTo(expected.b, 5);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('disposes the replaced overlay geometry and material', () => {
    const grid = new SpatialGrid(3, 3);
    const { tiles } = rendererWith(grid);
    tiles.setOverlay('water', { power: coverage(9, 0), water: coverage(9, 0) });
    const old = tiles.overlayMesh!;
    const geometrySpy = vi.spyOn(old.geometry, 'dispose');
    const materialSpy = vi.spyOn(old.material as THREE.Material, 'dispose');

    const idx = grid.index(2, 2);
    grid.set(2, 2, TILE_TYPES.ROAD);
    tiles.patchTiles(grid, [idx], {
      power: coverage(9, 0),
      water: coverage(9, 1),
    });

    expect(geometrySpy).toHaveBeenCalledTimes(1);
    expect(materialSpy).toHaveBeenCalledTimes(1);
  });

  it('leaves the overlay alone when no overlay is active', () => {
    const grid = new SpatialGrid(3, 3);
    const { tiles } = rendererWith(grid);
    expect(tiles.overlayMesh).toBeNull();
    grid.set(0, 0, TILE_TYPES.ROAD);
    tiles.patchTiles(grid, [grid.index(0, 0)], {
      power: coverage(9, 1),
      water: coverage(9, 1),
    });
    expect(tiles.overlayMesh).toBeNull();
  });
});

describe('TileRenderer incremental patch — empty delta', () => {
  it('does not rebuild the terrain, water surface, or overlay', () => {
    const grid = new SpatialGrid(4, 4);
    grid.set(1, 1, TILE_TYPES.WATER);
    const { tiles } = rendererWith(grid);
    tiles.setOverlay('power', { power: coverage(16, 0.25), water: coverage(16, 0) });

    const terrain = terrainOf(tiles);
    const terrainGeometry = terrain.geometry;
    const terrainBefore = (terrainGeometry.attributes.position as THREE.BufferAttribute).array.slice();
    const water = tiles.waterSurfaceMesh;
    const overlay = tiles.overlayMesh;
    const overlayColors = (overlay!.geometry.attributes.color as THREE.BufferAttribute).array.slice();

    // Offer new coverage with an empty change list — nothing may follow it,
    // not even the stored coverage source (an empty delta is frozen).
    tiles.patchTiles(grid, [], { power: coverage(16, 1), water: coverage(16, 1) });

    expect(terrainOf(tiles)).toBe(terrain);
    expect(terrainOf(tiles).geometry).toBe(terrainGeometry);
    expect((terrainGeometry.attributes.position as THREE.BufferAttribute).array).toEqual(terrainBefore);
    expect(tiles.waterSurfaceMesh).toBe(water);
    expect(tiles.overlayMesh).toBe(overlay);
    expect((overlay!.geometry.attributes.color as THREE.BufferAttribute).array).toEqual(overlayColors);

    // A later non-empty delta still uses the previously stored coverage.
    const idx = grid.index(2, 2);
    grid.set(2, 2, TILE_TYPES.ROAD);
    tiles.patchTiles(grid, [idx]);
    const colors = tiles.overlayMesh!.geometry.attributes.color;
    const ids = tiles.overlayMesh!.geometry.userData.tileIndices as number[];
    const at = ids.findIndex((tile) => tile === idx);
    // Stored coverage was 0.25 → red = 0.9 - 0.7*0.25; not the rejected 1.0.
    expect(colors.getX(at * 3)).toBeCloseTo(0.9 - 0.7 * 0.25, 5);
  });
});
