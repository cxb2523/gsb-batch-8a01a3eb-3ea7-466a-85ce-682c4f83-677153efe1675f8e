import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpatialGrid, generateTerrain } from '@autopolis/core';
import App from '../App';
import { installMemoryStorage } from '../../test/storage';
import { render } from '../../test/render';
import { MockWebSocket, installMockWebSocket, restoreMockWebSocket } from '../../test/mockWebSocket';

interface PatchedCall {
  changed: number[];
  resources: { power: number[]; water: number[] } | null | undefined;
}

const patched: PatchedCall[] = [];

// Replace only the WebGL viewport; the real App, engine hook and UI run.
vi.mock('../engine/CityScene', () => ({
  CityScene: class {
    dispose(): void {}
    replaceGrid(): void {}
    setOverlay(): void {}
    setWeather(): void {}
    patchGrid(
      _grid: unknown,
      changed: number[],
      _kind?: unknown,
      _damaged?: unknown,
      resources?: { power: number[]; water: number[] } | null,
    ): void {
      patched.push({ changed, resources });
    }
  },
}));

beforeEach(() => {
  patched.length = 0;
  installMockWebSocket();
  installMemoryStorage();
});
afterEach(() => {
  restoreMockWebSocket();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

function snapshot(tick = 42) {
  const grid = new SpatialGrid(8, 8);
  generateTerrain(grid, { seed: 1337 });
  const resources = { power: Array(64).fill(0), water: Array(64).fill(0) };
  return {
    type: 'world:state',
    tick,
    grid: grid.serialize(),
    stats: {
      population: 1,
      zones: { residential: 0, commercial: 0, industrial: 0 },
      infrastructure: { roadTiles: 0, railTiles: 0, powerPlants: 0, waterTowers: 0, roadComponents: 0 },
      powerCoverage: 0,
      waterCoverage: 0,
      roadComponents: 0,
    },
    city: { treasury: 1000, taxRate: 9, weather: 'clear' },
    events: [],
    history: [],
    resources,
  };
}

describe('App delta wiring', () => {
  it('hands the merged coverage data to the renderer on a world:delta', () => {
    const h = render(<App />);
    const ws = MockWebSocket.instances.at(-1)!;
    act(() => {
      ws.open();
      ws.message(snapshot(42));
    });
    expect(patched).toHaveLength(0);

    act(() =>
      ws.message({
        type: 'world:delta',
        tick: 43,
        baseTick: 42,
        tiles: [[5, 4, 0.5]],
        resources: { power: [[5, 0.75]], water: [[9, 1]] },
        city: { treasury: 1000, taxRate: 9, weather: 'clear' },
        events: [],
        history: [],
      }),
    );

    expect(patched).toHaveLength(1);
    expect(patched[0].changed).toEqual([5]);
    expect(patched[0].resources?.power[5]).toBe(0.75);
    expect(patched[0].resources?.water[9]).toBe(1);
    h.unmount();
  });
});
