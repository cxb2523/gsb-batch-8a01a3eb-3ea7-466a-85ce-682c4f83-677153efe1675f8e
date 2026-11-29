// Lifecycle tests for the backdrop/filter hand-off in src/scene/stage.js and
// src/scene/backdrop.js. The WebGPU layer is mocked: these tests track which passes,
// textures, materials and backdrops are created and disposed, not what the GPU draws.
import { beforeEach, describe, expect, test, vi } from 'vitest';

// ---- browser globals the stage asks for as it starts --------------------------------
globalThis.window ??= globalThis;
if (!globalThis.matchMedia) {
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// Shared mock state. vi.hoisted runs before the hoisted vi.mock factories.
const h = vi.hoisted(() => {
  const disposals = [];
  let nextId = 1;
  const track = (kind, extra = {}) => {
    const node = {
      id: nextId++,
      kind,
      isNode: true,
      isUniformNode: false,
      isConstNode: false,
      isRTTNode: false,
      disposed: false,
      dispose: undefined,
      ...extra,
    };
    node.dispose = vi.fn(() => {
      node.disposed = true;
      disposals.push(node);
    });
    return node;
  };

  class Vec {
    constructor(...values) {
      this.set(...values);
    }
    set(x = 0, y = 0, z = 0) {
      this.x = x;
      this.y = y;
      this.z = z;
      return this;
    }
    clone() {
      return new Vec(this.x, this.y, this.z);
    }
    copy(other) {
      this.x = other.x;
      this.y = other.y;
      this.z = other.z;
      return this;
    }
    add(v) {
      this.x += v.x;
      this.y += v.y;
      this.z += v.z;
      return this;
    }
    sub(v) {
      this.x -= v.x;
      this.y -= v.y;
      this.z -= v.z;
      return this;
    }
    lerp() {
      return this;
    }
    toArray() {
      return [this.x, this.y, this.z];
    }
    distanceTo() {
      return 1;
    }
  }

  const state = { passShouldThrow: false, pipelineShouldThrow: false };
  const passInstances = [];

  return { Vec, track, disposals, state, passInstances };
});
const { Vec, track, disposals, state: mockState, passInstances } = h;

vi.mock('three/webgpu', () => {
  class Node {
    constructor(type) {
      this.nodeType = type;
    }
  }
  class Object3D {
    constructor() {
      this.children = [];
      this.visible = true;
    }
    add(...children) {
      for (const child of children) {
        this.children.push(child);
        child.parent = this;
      }
    }
    remove(...children) {
      this.children = this.children.filter((child) => !children.includes(child));
    }
  }
  class Group extends Object3D {}
  class Scene extends Object3D {}
  class Color {
    set() {
      return this;
    }
  }
  class Camera extends Object3D {
    constructor() {
      super();
      this.position = new h.Vec(0, 0, 0);
      this.projectionMatrix = { clone: () => ({ copy() {} }) };
    }
    lookAt() {}
    updateProjectionMatrix() {}
    updateMatrixWorld() {}
  }
  class PerspectiveCamera extends Camera {}
  class Geometry {}
  class PlaneGeometry extends Geometry {}
  class Material {
    constructor() {
      this.dispose = vi.fn(() => h.disposals.push(this));
    }
  }
  class NodeMaterial extends Material {}
  class Mesh extends Object3D {
    constructor(geometry, material) {
      super();
      this.geometry = geometry;
      this.material = material;
    }
  }
  class WebGPURenderer {
    constructor() {
      this.backend = {
        isWebGPUBackend: true,
        createRenderPipeline: vi.fn(),
        destroyPipeline: vi.fn(),
      };
      this.onDeviceLost = vi.fn();
    }
    async init() {}
    dispose() {}
    setPixelRatio() {}
    setSize() {}
    setRenderTarget() {}
    getRenderTarget() {
      return null;
    }
    render() {}
    compileAsync() {
      return Promise.resolve();
    }
    getDrawingBufferSize(v) {
      return v;
    }
  }
  class RenderPipeline {
    constructor(renderer, output) {
      if (h.state.pipelineShouldThrow) throw new Error('pipeline failed');
      this.renderer = renderer;
      this.output = output;
      this.render = vi.fn();
      this.disposed = false;
      this.dispose = vi.fn(() => {
        this.disposed = true;
        h.disposals.push(this);
      });
    }
  }
  return {
    Color,
    Group,
    Mesh,
    Node,
    NodeMaterial,
    PerspectiveCamera,
    PlaneGeometry,
    RenderPipeline,
    Scene,
    Vector2: h.Vec,
    Vector3: h.Vec,
    WebGPURenderer,
    DoubleSide: 2,
  };
});

vi.mock('three/tsl', () => {
  const uvAxis = (name, value) => h.track(name, { oneMinus: () => h.track(`${name}-oneMinus`), value });
  return {
    uniform: (value) => ({ value }),
    vec4: (...parts) => ({ isNode: true, parts }),
    vec2: (x, y) => ({ isNode: true, x, y }),
    vec3: (x, y, z) => ({ isNode: true, x, y, z }),
    screenUV: Object.assign(h.track('screenUV'), { x: uvAxis('screenUV-x', 0.5), y: uvAxis('screenUV-y', 0.5) }),
    positionGeometry: { xy: h.track('positionXY') },
    uv: () => h.track('uv'),
    pass: (scene, camera) => {
      if (h.state.passShouldThrow) throw new Error('pass failed');
      const node = h.track('pass', {
        scene,
        camera,
        renderTarget: h.track('passRenderTarget'),
        getTextureNode: vi.fn((scope) => h.track(`pass-${scope}`)),
      });
      h.passInstances.push(node);
      return node;
    },
    rtt: (input) => {
      const node = h.track('rtt', { isRTTNode: true, node: input, renderTarget: h.track('rttRenderTarget') });
      node.sample = () => h.track('sample');
      return node;
    },
  };
});

vi.mock('three/addons/controls/OrbitControls.js', () => ({
  OrbitControls: class OrbitControls {
    constructor(camera, domElement) {
      this.camera = camera;
      this.domElement = domElement;
      this.target = new h.Vec();
      this.cursor = { set() {} };
      this._listeners = {};
    }
    addEventListener(type, fn) {
      (this._listeners[type] ??= []).push(fn);
    }
    update() {}
    set() {}
  },
}));

vi.mock('../src/scene/ridge-mesh.js', () => ({ WIDTH: 16 }));
vi.mock('../src/looks/lib/filter-feedback.js', () => ({ forgetAll: vi.fn() }));
vi.mock('../src/looks/lib/filter-ground.js', () => ({
  handOn: vi.fn((output) => output),
  handedBy: vi.fn(() => undefined),
}));

import { createStage } from '../../src/scene/stage.js';
import { createBackdrop } from '../../src/scene/backdrop.js';

function canvasEl() {
  return {
    clientWidth: 320,
    clientHeight: 240,
    addEventListener() {},
  };
}

// Marks a made backdrop's dispose so tests can tell whether it ran.
function watchDispose(made) {
  const original = made.dispose;
  made.disposed = false;
  made.dispose = vi.fn(() => {
    made.disposed = true;
    original.call(made);
  });
  return made;
}

// A filter entry whose build records its parts; `fail` makes it throw instead.
function filterEntry(name, { fail = false } = {}) {
  return {
    name,
    build: vi.fn(() => {
      if (fail) throw new Error(`${name} build failed`);
      return { output: track(`${name}-output`), dispose: vi.fn() };
    }),
  };
}

const filterContext = { camera: {} };

describe('backdrop switching', () => {
  let scene;
  let backdrop;

  beforeEach(async () => {
    disposals.length = 0;
    passInstances.length = 0;
    mockState.passShouldThrow = false;
    mockState.pipelineShouldThrow = false;
    const stage = await createStage(canvasEl());
    scene = stage.scene;
    backdrop = createBackdrop({
      scene,
      shared: { background: track('background') },
      resolution: { value: { set() {} } },
      pixelRatio: { value: 1 },
      renderer: stage.renderer,
    });
  });

  test('1: a new backdrop that fails to build leaves the old group on the scene and the old backdrop undisposed', () => {
    const oldEntry = { name: 'old', build: () => ({ colour: track('old-colour'), dispose: vi.fn() }) };
    const old = watchDispose(backdrop.make(oldEntry));
    backdrop.put(old);
    expect(scene.children).toContain(old.group);

    const failing = {
      name: 'failing',
      build: vi.fn(() => {
        throw new Error('shader blew up');
      }),
    };
    expect(() => backdrop.set(failing)).toThrow('shader blew up');

    // The old backdrop is still exactly where it was, and was never told to dispose.
    expect(scene.children).toContain(old.group);
    expect(old.disposed).toBe(false);
    expect(failing.build).toHaveBeenCalledOnce();
  });

  test('a failure after some parts were built gives those parts back without touching the scene', () => {
    const old = watchDispose(backdrop.make({ name: 'old', build: () => ({}) }));
    backdrop.put(old);

    const ownDispose = vi.fn();
    const failing = {
      name: 'failing',
      // Allocates an rtt texture, then throws when the backdrop asks for props.
      build: () => ({ colour: track('partial-colour'), dispose: ownDispose }),
      props() {
        throw new Error('props build failed');
      },
    };
    expect(() => backdrop.make(failing)).toThrow('props build failed');
    expect(ownDispose).toHaveBeenCalledOnce();
    expect(scene.children).toEqual([old.group]);
    expect(old.disposed).toBe(false);
  });

  test('a successful swap removes and disposes only the old backdrop', () => {
    const first = watchDispose(backdrop.make({ name: 'first', build: () => ({}) }));
    backdrop.put(first);
    const second = watchDispose(backdrop.make({ name: 'second', build: () => ({}) }));
    backdrop.put(second);
    expect(scene.children).not.toContain(first.group);
    expect(scene.children).toContain(second.group);
    expect(first.disposed).toBe(true);
    expect(second.disposed).toBe(false);
  });

  test('a throwing part dispose during a failed build does not stop the other cleanups', () => {
    const old = watchDispose(backdrop.make({ name: 'old', build: () => ({}) }));
    backdrop.put(old);

    const failing = {
      name: 'failing',
      // A picture texture is made, then the part's own dispose throws when the later
      // props call fails: the picture and material must still be released.
      build: () => ({
        colour: track('partial-colour'),
        dispose: vi.fn(() => {
          throw new Error('part dispose failed');
        }),
      }),
      props() {
        throw new Error('props build failed');
      },
    };
    expect(() => backdrop.make(failing)).toThrow('props build failed');
    // Every rtt texture the failed build made was disposed despite the throwing part.
    const rtts = disposals.filter((node) => node.kind === 'rtt');
    expect(rtts.length).toBeGreaterThan(0);
    expect(rtts.every((node) => node.disposed)).toBe(true);
    // The old backdrop remains the one in the scene.
    expect(scene.children).toEqual([old.group]);
    expect(old.disposed).toBe(false);
  });
});

describe('filter chain lifecycle', () => {
  let stage;

  beforeEach(async () => {
    disposals.length = 0;
    passInstances.length = 0;
    mockState.passShouldThrow = false;
    mockState.pipelineShouldThrow = false;
    stage = await createStage(canvasEl());
  });

  test('2: with a filter the scene is drawn into the pass and the chain reads it', () => {
    const entry = filterEntry('telly');
    const made = stage.makeFilters([entry], filterContext);
    expect(passInstances).toHaveLength(1);
    expect(entry.build).toHaveBeenCalledOnce();
    // The filter was handed the scene pass, not the canvas, and reads its output texture.
    const given = entry.build.mock.calls[0][0];
    expect(given.pass).toBe(passInstances[0]);
    expect(passInstances[0].getTextureNode).toHaveBeenCalledWith('output');
    expect(given.colour).toBe(passInstances[0].getTextureNode.mock.results[0].value);
    stage.putFilters(made);
    stage.render();
    expect(made.pipeline.render).toHaveBeenCalled();
    // The pass stays while the chain reads it.
    expect(passInstances[0].disposed).toBe(false);
  });

  test('3: going from a filtered look to no filters disposes the scene pass and nulls it', () => {
    const made = stage.makeFilters([filterEntry('vhs')], filterContext);
    stage.putFilters(made);
    expect(passInstances).toHaveLength(1);
    expect(passInstances[0].disposed).toBe(false);

    stage.setFilters([], filterContext);
    expect(passInstances[0].disposed).toBe(true);
    // A later chain makes a fresh pass rather than reusing the released one.
    const again = stage.makeFilters([filterEntry('telly')], filterContext);
    expect(passInstances).toHaveLength(2);
    expect(passInstances[1].disposed).toBe(false);
    stage.putFilters(again);
  });

  test('putFilters releases the old chain once the new one is in place', () => {
    const first = stage.makeFilters([filterEntry('a')], filterContext);
    stage.putFilters(first);
    const second = stage.makeFilters([filterEntry('b')], filterContext);
    // While waiting, both chains hold the one shared pass.
    expect(passInstances).toHaveLength(1);
    expect(first.pipeline.disposed).toBe(false);
    stage.putFilters(second);
    expect(first.pipeline.disposed).toBe(true);
    expect(second.pipeline.disposed).toBe(false);
    expect(passInstances[0].disposed).toBe(false);
    stage.putFilters(null);
    expect(second.pipeline.disposed).toBe(true);
    expect(passInstances[0].disposed).toBe(true);
  });

  test('dropFilters releases a waiting chain and never touches the chain in use', () => {
    const on = stage.makeFilters([filterEntry('on')], filterContext);
    stage.putFilters(on);
    const spare = stage.makeFilters([filterEntry('spare')], filterContext);
    stage.dropFilters(spare);
    expect(spare.pipeline.disposed).toBe(true);
    expect(on.pipeline.disposed).toBe(false);
    // Dropping the active chain through this entry-point does nothing.
    stage.dropFilters(on);
    expect(on.pipeline.disposed).toBe(false);
    // The active chain still reads the pass, so it survives.
    expect(passInstances[0].disposed).toBe(false);
  });

  test('4: a build that fails part-way disposes every filter part and texture already made', () => {
    const good = filterEntry('good');
    const bad = filterEntry('bad', { fail: true });
    expect(() => stage.makeFilters([good, bad], filterContext)).toThrow('bad build failed');
    expect(good.build).toHaveBeenCalledOnce();
    // The good filter's part was disposed even though the second filter threw.
    const goodPart = good.build.mock.results[0].value;
    expect(goodPart.dispose).toHaveBeenCalledOnce();
    // The intermediate rtt textures made between the filters were disposed too.
    const rtts = disposals.filter((node) => node.kind === 'rtt');
    expect(rtts.length).toBeGreaterThan(0);
    expect(rtts.every((node) => node.disposed)).toBe(true);
  });

  test('4c: a dispose that throws during cleanup does not stop the rest, and the build error survives', () => {
    const throwing = {
      name: 'throwing',
      build: vi.fn(() => ({
        output: track('throwing-output'),
        dispose: vi.fn(() => {
          throw new Error('part dispose failed');
        }),
      })),
    };
    const bad = filterEntry('bad', { fail: true });
    expect(() => stage.makeFilters([throwing, bad], filterContext)).toThrow('bad build failed');
    // The throwing part's dispose was attempted, and the textures after it were still freed.
    const part = throwing.build.mock.results[0].value;
    expect(part.dispose).toHaveBeenCalledOnce();
    const rtts = disposals.filter((node) => node.kind === 'rtt');
    expect(rtts.length).toBeGreaterThan(0);
    expect(rtts.every((node) => node.disposed)).toBe(true);
    // The pass had no reader left, so it was released regardless of the throwing dispose.
    expect(passInstances[0].disposed).toBe(true);
  });

  test('4b: a failure while the pass itself is created leaves no chain and no pass', () => {
    mockState.passShouldThrow = true;
    expect(() => stage.makeFilters([filterEntry('x')], filterContext)).toThrow('pass failed');
    expect(passInstances).toHaveLength(0);
    mockState.passShouldThrow = false;
    // A retry starts clean and still gets a pass.
    const made = stage.makeFilters([filterEntry('y')], filterContext);
    expect(passInstances).toHaveLength(1);
    stage.putFilters(made);
  });

  test('a RenderPipeline that fails to construct is cleaned up with the rest of the build', () => {
    mockState.pipelineShouldThrow = true;
    const entry = filterEntry('z');
    expect(() => stage.makeFilters([entry], filterContext)).toThrow('pipeline failed');
    mockState.pipelineShouldThrow = false;
    const part = entry.build.mock.results[0].value;
    expect(part.dispose).toHaveBeenCalledOnce();
    // Nothing waits, and the pass had no other reader: it was given back.
    expect(passInstances[0].disposed).toBe(true);
  });

  test('5: a waiting chain keeps the scene pass even with no chain in use', () => {
    // No chain on; a chain made ahead and not yet put still reads the pass.
    const made = stage.makeFilters([filterEntry('ahead')], filterContext);
    expect(passInstances).toHaveLength(1);
    expect(passInstances[0].disposed).toBe(false);
    // The waiting set is what holds it: dropping the chain releases the pass at last.
    stage.dropFilters(made);
    expect(made.pipeline.disposed).toBe(true);
    expect(passInstances[0].disposed).toBe(true);
  });

  test('5b: a tidy while another chain waits cannot take the pass from it', () => {
    // A chain made ahead and left waiting reads the shared pass.
    const waiting = stage.makeFilters([filterEntry('ahead')], filterContext);
    // A second build fails: its cleanup ends in tidyPass(), which must not kill the pass
    // the waiting chain still reads.
    expect(() => stage.makeFilters([filterEntry('boom', { fail: true })], filterContext)).toThrow('boom build failed');
    expect(passInstances[0].disposed).toBe(false);
    // Switching to a look with no filters runs tidyPass() too; the waiting chain holds on.
    stage.setFilters([], filterContext);
    expect(passInstances[0].disposed).toBe(false);
    expect(waiting.pipeline.disposed).toBe(false);
    stage.dropFilters(waiting);
    expect(passInstances[0].disposed).toBe(true);
  });

  test('no filters at all builds nothing and draws the scene straight out', () => {
    expect(stage.makeFilters([], filterContext)).toBeNull();
    expect(passInstances).toHaveLength(0);
    const renderSpy = vi.spyOn(stage.renderer, 'render');
    stage.render();
    expect(renderSpy).toHaveBeenCalled();
  });
});
