// Rebuilding the office layout must reset seat occupancy and free the old furniture: `npm test`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Office, PublicAgent, Visitor } from '../../../shared/types.ts';
import type { OfficeItem } from '../../../shared/catalog.ts';
import { seatPoint } from '../../../shared/catalog.ts';
import type { World as WorldType } from './world.ts';

// ---------------------------------------------------------------- headless browser stand-ins

/** A WebGL context that answers enough of three.js' questions to build a renderer without a GPU. */
function fakeWebGL(canvas: HTMLCanvasElement) {
  const constants: Record<string, number> = {};
  let next = 1;
  const strings: Record<string, string> = {
    VERSION: 'WebGL 2.0 (test)', SHADING_LANGUAGE_VERSION: 'WebGL GLSL ES 3.00', VENDOR: 'test', RENDERER: 'test',
  };
  const base: Record<string, unknown> = {
    canvas,
    drawingBufferWidth: 300,
    drawingBufferHeight: 150,
    getContextAttributes: () => ({ alpha: true, antialias: false, depth: true, stencil: true, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false }),
    getParameter: (p: number) => {
      const name = Object.keys(constants).find(key => constants[key] === p);
      return name && strings[name] ? strings[name] : 16;
    },
    getExtension: () => null,
    getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
    getSupportedExtensions: () => [],
    isContextLost: () => false,
    getError: () => 0,
    createTexture: () => ({}), createBuffer: () => ({}), createFramebuffer: () => ({}), createRenderbuffer: () => ({}),
    createProgram: () => ({}), createShader: () => ({}), getUniformLocation: () => ({}), getAttribLocation: () => 0,
    getActiveUniform: () => ({ name: 'u', size: 1, type: 0 }), getActiveAttrib: () => ({ name: 'a', size: 1, type: 0 }),
    getProgramParameter: () => 1, getShaderParameter: () => true, getShaderInfoLog: () => '', getProgramInfoLog: () => '',
    getUniformBlockIndex: () => 0, getActiveUniformBlockParameter: () => 0, getIndexedParameter: () => null,
  };
  return new Proxy(base, {
    get(target, prop: string | symbol) {
      if (typeof prop === 'symbol') return (target as Record<symbol, unknown>)[prop];
      if (prop in target) return target[prop];
      if (/^[A-Z0-9_]+$/.test(prop)) {
        if (!(prop in constants)) constants[prop] = next++;
        return constants[prop];
      }
      return () => undefined;
    },
  });
}

/**
 * Installs the browser globals World needs before its module (furniture evaluates canvas textures on import). 2D canvas
 * is unavailable and reports no context, which the builders tolerate.
 */
function installDom() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.devicePixelRatio = 1;
  g.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  g.requestAnimationFrame = () => 0;
  g.cancelAnimationFrame = () => {};
  g.addEventListener = dom.window.addEventListener.bind(dom.window);
  Object.defineProperty(g, 'navigator', { value: dom.window.navigator, configurable: true });
  const canvasProto = dom.window.HTMLCanvasElement.prototype as unknown as { getContext(type: string): unknown };
  const original = canvasProto.getContext;
  canvasProto.getContext = function (this: HTMLCanvasElement, type: string) {
    return type === '2d' ? null : fakeWebGL(this);
  };
  return { dom, restore: () => { canvasProto.getContext = original; } };
}

// The module is loaded lazily: World and furniture need `document` at import time.
let WorldClass: typeof WorldType | null = null;
async function loadWorld() {
  if (!WorldClass) WorldClass = (await import('./world.ts')).World;
  return WorldClass;
}

function buildWorld(module: typeof WorldType, container: HTMLElement) {
  return new module(container, {
    onSelectAgent() {}, onInteract() {}, onEnterRoom() {}, onCoffeeMachine() {}, onCoffee() {},
    onSelectVisitor() {}, onAttention() {}, onDropTask() {}, onDropFile() {},
  });
}

function newContainer(dom: JSDOM, width = 320, height = 240) {
  const container = dom.window.document.createElement('div');
  Object.defineProperty(container, 'clientWidth', { value: width, configurable: true });
  Object.defineProperty(container, 'clientHeight', { value: height, configurable: true });
  dom.window.document.body.appendChild(container);
  return container;
}

// ---------------------------------------------------------------- fixtures

const office = (items: OfficeItem[], width = 24, depth = 24): Office => ({ name: 'test', width, depth, floorColor: '#f6f7f9', wallColor: '#ffffff', items });

const agent = (id: string, over: Partial<PublicAgent> = {}): PublicAgent => ({
  id, name: id, kind: 'agent', provider: 'claude', role: '', color: '#3b82f6', prompt: '', model: '', cwd: '', permissionMode: '',
  allowedTools: '', team: '', sessionId: null, totalCost: 0, hiredAt: 0, status: 'idle', activity: '', currentTaskId: null, queued: 0,
  deskId: null, ...over,
});

const layoutA: OfficeItem[] = [
  { id: 'sofa-a', type: 'sofa', x: 2, z: 2, rot: 0 },
  { id: 'sofa-b', type: 'sofa', x: 8, z: 2, rot: 0 },
  { id: 'coffee-a', type: 'coffee', x: 14, z: 2, rot: 0 },
];
const layoutB: OfficeItem[] = [
  { id: 'sofa-a', type: 'sofa', x: 4, z: 12, rot: 90 },
  { id: 'coffee-a', type: 'coffee', x: 12, z: 12, rot: 0 },
];

/** Plans every agent the way the frame loop does: decide the goal, then route to it. */
function decideAll(world: WorldType) {
  const now = performance.now();
  return [...world.avatars.keys()].map(id => {
    const av = world.avatars.get(id)!;
    const goal = world.decide(av, now);
    world.route(av, goal);
    return { id, goal };
  });
}

// ---------------------------------------------------------------- tests

test('a layout rebuild empties seat claims, drops old goals and lets everyone pick fresh, non-conflicting spots', async () => {
  const { restore } = installDom();
  try {
    const World = await loadWorld();
    const dom = (globalThis as unknown as { window: JSDOM['window'] }).window;
    const world = buildWorld(World, newContainer(dom as unknown as JSDOM));
    world.setOffice(office(layoutA));
    world.setAgents([agent('a1'), agent('a2'), agent('a3')]);

    const before = decideAll(world);
    const claimsBefore = world.occupancy();
    assert.ok(claimsBefore.claims.size > 0, 'idle agents claimed spots in the first layout');
    assert.ok(before.every(({ goal }) => !!goal), 'every idle agent got a goal');
    for (const { id } of before) assert.ok(world.avatars.get(id)!.goal, `${id} was walking to its old spot`);
    const oldPoints = [...claimsBefore.points.values()].map(p => `${p.x.toFixed(3)},${p.z.toFixed(3)}`);

    // Change the layout: sofas and the coffee machine move and one sofa disappears.
    world.setOffice(office(layoutB));

    const cleared = world.occupancy();
    assert.equal(cleared.claims.size, 0, 'no spot stays claimed after a rebuild');
    assert.equal(cleared.points.size, 0, 'no occupied coordinate stays registered');
    // No item of the new office offers the coordinates the old layout held.
    const newSpots = layoutB.flatMap(item => world.spotsOf(item).map(spot => `${spot.goal.x.toFixed(3)},${spot.goal.z.toFixed(3)}`));
    assert.ok(oldPoints.every(point => !newSpots.includes(point)), 'the new layout cannot still record the old spot coordinates');
    for (const id of ['a1', 'a2', 'a3']) {
      const av = world.avatars.get(id)!;
      assert.equal(av.spot, null, `${id} no longer holds an old spot`);
      assert.equal(av.goal, null, `${id} dropped its old goal`);
      assert.equal(av.goalKey, '', `${id} will route again`);
      assert.equal(av.idleGoal, null, `${id} will pick again`);
      assert.equal(av.path.length, 0, `${id} dropped its old path`);
    }

    // Picking again on the new layout: one spot per person, no coordinate shared.
    const after = decideAll(world);
    assert.ok(after.every(({ goal }) => !!goal), 'every idle agent picked a new spot');
    const coordinates = after.map(({ goal }) => `${goal.x.toFixed(3)},${goal.z.toFixed(3)}`);
    assert.equal(new Set(coordinates).size, coordinates.length, 'two agents never hold the same point');
    const claimsAfter = world.occupancy();
    const poiPicks = after.filter(({ goal }) => goal.key?.startsWith('poi:'));
    assert.ok(poiPicks.length > 0, 'at least one agent took a furniture spot');
    assert.equal(claimsAfter.claims.size, poiPicks.length, 'every furniture pick is registered');
    assert.deepEqual([...claimsAfter.claims.values()].sort(), poiPicks.map(a => a.id).sort());
    assert.equal(claimsAfter.points.size, poiPicks.length);
    const points = [...claimsAfter.points.values()].map(p => `${p.x.toFixed(3)},${p.z.toFixed(3)}`);
    assert.equal(new Set(points).size, points.length, 'claimed coordinates are distinct');

    // A second rebuild starts from a clean registry again, however the first one ended.
    world.setOffice(office([...layoutA, { id: 'bed-1', type: 'bed', x: 20, z: 16, rot: 0 }]));
    assert.deepEqual([world.occupancy().claims.size, world.occupancy().points.size], [0, 0], 'a second rebuild resets occupancy too');

    // A same-items update (e.g. a color change) is not a layout change: the agents keep their plans.
    decideAll(world);
    world.setOffice(office([...layoutA, { id: 'bed-1', type: 'bed', x: 20, z: 16, rot: 0 }], 24, 24));
    assert.ok(world.occupancy().claims.size > 0, 're-setting the same plan keeps occupancy');
  } finally {
    restore();
  }
});

test('a rebuild sends visitors back to a fresh waiting spot instead of an old one that is now occupied', async () => {
  const { restore } = installDom();
  try {
    const World = await loadWorld();
    const dom = (globalThis as unknown as { window: JSDOM['window'] }).window;
    const world = buildWorld(World, newContainer(dom as unknown as JSDOM));
    world.setOffice(office(layoutA));
    const visitor = (id: string, number: number): Visitor => ({
      id, kind: 'pr', number, title: 'Fix', url: '', author: 'octo', body: '', status: 'waiting', agentId: null, createdAt: 0, decidedAt: null,
    });
    world.setVisitors([visitor('pr-1', 1)]);

    // Give the visitor a plan on the old layout, then rebuild with a plant where they used to wait.
    const staying = world.visitorAvatar('pr-1')!;
    const oldHome = staying.home!;
    world.route(staying, oldHome);
    assert.ok(staying.goal, 'the visitor was walking to its old waiting spot');

    world.setOffice(office([...layoutB, { id: 'plant-block', type: 'plant', x: Math.floor(oldHome.x), z: Math.floor(oldHome.z) }]));
    assert.equal(staying.goal, null, 'the old waiting goal was dropped');
    assert.equal(staying.path.length, 0, 'the old path was dropped');
    // setVisitors (called by setOffice) hands them a new home on the new layout, clear of the plant.
    assert.ok(staying.home, 'the visitor has a waiting spot on the new layout');
    assert.notDeepEqual(staying.home, oldHome, 'it is not the now-blocked old spot');
    const { width: W } = world.office;
    assert.equal(world.grid[Math.floor(staying.home!.z) * W + Math.floor(staying.home!.x)], 0, 'and it is on free floor');
  } finally {
    restore();
  }
});

test('a working agent keeps its own desk through a rebuild instead of being sent wandering', async () => {
  const { restore } = installDom();
  try {
    const World = await loadWorld();
    const dom = (globalThis as unknown as { window: JSDOM['window'] }).window;
    const world = buildWorld(World, newContainer(dom as unknown as JSDOM));
    world.setOffice(office([{ id: 'desk-1', type: 'desk', x: 3, z: 3, rot: 0 }, ...layoutA]));
    world.setAgents([agent('worker', { status: 'working', deskId: 'desk-1' }), agent('idler')]);

    const first = world.decide(world.avatars.get('worker')!, performance.now());
    assert.equal(first.key, 'desk:desk-1');
    assert.equal(first.pose, 'sit');

    // The desk moves; the worker's layout is rebuilt as well.
    const moved: OfficeItem[] = [{ id: 'desk-1', type: 'desk', x: 10, z: 8, rot: 0 }, ...layoutB];
    world.setOffice(office(moved));
    const av = world.avatars.get('worker')!;
    assert.equal(av.goal, null, 'the old goal was dropped');
    assert.equal(av.path.length, 0, 'the old path was dropped');

    const again = world.decide(av, performance.now());
    const seat = seatPoint(moved, 'desk-1')!;
    assert.equal(again.key, 'desk:desk-1', 'a working agent still heads for its desk');
    assert.equal(again.pose, 'sit');
    assert.ok(Math.abs(again.x - seat.x) < 1e-9 && Math.abs(again.z - seat.z) < 1e-9, 'at the new desk position');
  } finally {
    restore();
  }
});

test('an idle agent with a sign stays at its desk through a rebuild, not off to a lounge spot', async () => {
  const { restore } = installDom();
  try {
    const World = await loadWorld();
    const dom = (globalThis as unknown as { window: JSDOM['window'] }).window;
    const world = buildWorld(World, newContainer(dom as unknown as JSDOM));
    const base: OfficeItem[] = [{ id: 'desk-2', type: 'desk', x: 3, z: 3, rot: 0 }, ...layoutA];
    world.setOffice(office(base));
    world.setAgents([agent('flagged', { status: 'idle', deskId: 'desk-2' })]);
    world.setAttention({ flagged: { kind: 'error', tone: 'alert', icon: '❌', text: 'boom', target: 'tasks' } });

    // Let it pick an idle spot first, so there is a stale goal to clear.
    world.decide(world.avatars.get('flagged')!, performance.now());
    world.setOffice(office([{ id: 'desk-2', type: 'desk', x: 12, z: 9, rot: 0 }, ...layoutB]));

    const av = world.avatars.get('flagged')!;
    assert.equal(av.goal, null, 'old goal dropped');
    const goal = world.decide(av, performance.now());
    assert.equal(goal.key, 'desk:desk-2', 'a flagged agent is not turned into a loiterer');
    assert.equal(goal.pose, 'sit');
  } finally {
    restore();
  }
});

test('each rebuild disposes the previous build\'s own geometry, materials and textures and removes old CSS2D labels from the DOM', async () => {
  const { restore } = installDom();
  try {
    const World = await loadWorld();
    const { isSharedResource } = await import('./resources.ts');
    const dom = (globalThis as unknown as { window: JSDOM['window'] }).window;
    const document = (globalThis as unknown as { document: Document }).document;
    const world = buildWorld(World, newContainer(dom as unknown as JSDOM));
    // A parking pad and a labelled zone each make their own canvas texture and material, one per build.
    const layoutWithTextures: OfficeItem[] = [
      ...layoutA,
      { id: 'park-1', type: 'parking', x: 16, z: 16, w: 3, d: 2 },
      { id: 'zone-1', type: 'zone', x: 0, z: 8, w: 8, d: 6, label: 'Lounge', room: 'lounge', tint: '#eef1f5' },
    ];

    world.setOffice(office(layoutWithTextures));
    const firstBuild = world.mergedGeometry();
    assert.ok(firstBuild.length > 0, 'the first build merged furniture parts');

    // Everything the build owns, split into per-build resources and shared caches.
    const ownGeometries = new Set<THREE.BufferGeometry>();
    const ownMaterials = new Set<THREE.Material>();
    const ownTextures = new Set<THREE.Texture>();
    const shared = new Set<THREE.Material | THREE.BufferGeometry>();
    world.itemGroup.traverse(object => {
      const mesh = object as THREE.Mesh;
      if (mesh.geometry?.isBufferGeometry) (isSharedResource(mesh.geometry) ? shared : ownGeometries).add(mesh.geometry);
      for (const material of Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []) {
        if (isSharedResource(material)) { shared.add(material); continue; }
        ownMaterials.add(material);
        for (const value of Object.values(material)) if ((value as THREE.Texture)?.isTexture) ownTextures.add(value as THREE.Texture);
      }
    });
    assert.ok(ownGeometries.size > 0 && ownMaterials.size > 0 && ownTextures.size >= 2, 'the build made its own texture-backed materials');
    assert.ok(shared.size > 0, 'the build also reuses shared materials');
    const disposed = new Set<THREE.BufferGeometry | THREE.Material | THREE.Texture>();
    const watch = (resource: THREE.BufferGeometry | THREE.Material | THREE.Texture) => resource.addEventListener('dispose', () => void disposed.add(resource));
    ownGeometries.forEach(watch);
    ownMaterials.forEach(watch);
    ownTextures.forEach(watch);
    shared.forEach(watch);

    // A CSS2D label attached to an item (as labels in the item group are) must not outlive its furniture either.
    const labelElement = document.createElement('div');
    document.body.appendChild(labelElement);
    world.itemGroup.add(new CSS2DObject(labelElement));

    world.setOffice(office(layoutB));
    for (const geometry of ownGeometries) assert.ok(disposed.has(geometry), 'an old geometry was disposed');
    for (const material of ownMaterials) assert.ok(disposed.has(material), 'an old material was disposed');
    for (const texture of ownTextures) assert.ok(disposed.has(texture), 'an old texture was disposed');
    for (const material of shared) assert.equal(disposed.has(material), false, 'a shared resource survives the rebuild');
    for (const mesh of firstBuild) assert.equal(mesh.parent, null, 'the old merged mesh left the scene');
    assert.equal(labelElement.parentNode, null, 'the old label element left the DOM');

    const secondBuild = world.mergedGeometry();
    const disposedSecond = new Set<THREE.BufferGeometry>();
    for (const mesh of secondBuild) mesh.geometry.addEventListener('dispose', () => disposedSecond.add(mesh.geometry));
    world.setOffice(office([...layoutB, { id: 'bed-1', type: 'bed', x: 2, z: 18, rot: 0 }]));
    assert.equal(disposedSecond.size, secondBuild.length, 'a second rebuild disposes that build too');
    const thirdBuild = world.mergedGeometry();
    assert.ok(thirdBuild.length > 0, 'the newest build has its own merged meshes');
    for (const mesh of thirdBuild) assert.equal(mesh.parent, world.itemGroup, 'only the newest merged meshes are in the scene');
    // Nothing of an earlier build is left under the item group, and the DOM holds no stale label elements.
    for (const stale of secondBuild) assert.equal(world.itemGroup.children.includes(stale), false, 'a rebuild leaves no old merged mesh behind');
    assert.equal(document.body.contains(labelElement), false, 'no label element is left in the DOM');
  } finally {
    restore();
  }
});
