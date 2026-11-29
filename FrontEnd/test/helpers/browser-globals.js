// Minimal browser-environment stubs so the ES-module game code can run under
// Node's built-in test runner (no DOM, no canvas, no bundler required).
// This file must be imported before any src/game module: ESM evaluates imports
// in order, and game-config.js reads window dimensions at class-definition time.

function createCtxStub() {
  // Any property access returns a jest-like no-op function; plain props
  // (e.g. ctx.font) can still be assigned and read.
  return new Proxy(
    { font: "" },
    {
      get(target, prop) {
        if (prop in target) {
          return target[prop];
        }
        return () => {};
      },
      set(target, prop, value) {
        target[prop] = value;
        return true;
      },
    }
  );
}

export function installBrowserGlobals() {
  const listeners = {};

  const windowStub = {
    innerWidth: 1024,
    innerHeight: 768,
    addEventListener: (type, handler) => {
      (listeners[type] ||= []).push(handler);
    },
    removeEventListener: () => {},
  };

  const ctxStub = createCtxStub();

  const canvasStub = {
    width: 0,
    height: 0,
    listeners,
    addEventListener: (type, handler) => {
      (listeners[type] ||= []).push(handler);
    },
    removeEventListener: () => {},
    getContext: () => ctxStub,
  };

  globalThis.window = windowStub;
  globalThis.document = {
    querySelector: () => canvasStub,
  };

  class ImageStub {
    constructor() {
      this.src = "";
    }
  }
  globalThis.Image = globalThis.Image || ImageStub;

  // Node 24 ships Blob and URL globally, but URL lacks object-URL helpers.
  globalThis.URL.createObjectURL =
    globalThis.URL.createObjectURL || (() => "blob:stub");
  globalThis.URL.revokeObjectURL =
    globalThis.URL.revokeObjectURL || (() => {});

  // Prevent the game loop from self-scheduling recursively in tests.
  globalThis.requestAnimationFrame =
    globalThis.requestAnimationFrame || (() => 0);
  globalThis.cancelAnimationFrame =
    globalThis.cancelAnimationFrame || (() => {});

  return { windowStub, canvasStub, ctxStub, listeners };
}

// Self-install on import so the module also works as a --import preload and as
// a side-effect-only import. Re-running is harmless: the stubs are recreated.
installBrowserGlobals();
