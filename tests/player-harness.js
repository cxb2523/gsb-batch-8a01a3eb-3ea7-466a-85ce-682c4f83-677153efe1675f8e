'use strict';

/**
 * Boots extension/content.js inside a fake browser environment. Tests drive the
 * player the way a user would (link clicks, close button, volume bar, storage
 * changes) and assert on the fake WaveSurfer/AudioContext instances, so no
 * test-only hooks are needed in production code.
 */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const {
  FakeElement,
  FakeWaveSurfer,
  FakeAudioContext,
  createFakeDocument,
} = require('./fakes');

const CONTENT_PATH = path.resolve(__dirname, '..', 'extension', 'content.js');
const CONTENT_SOURCE = fs.readFileSync(CONTENT_PATH, 'utf8');

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function createChrome({ storage = {}, getMessage } = {}) {
  const store = { ...storage };
  const changeListeners = [];

  const chrome = {
    storage: {
      local: {
        get(keys, callback) {
          let result;
          if (keys === null || keys === undefined) {
            result = { ...store };
          } else if (typeof keys === 'string') {
            result = keys in store ? { [keys]: store[keys] } : {};
          } else if (Array.isArray(keys)) {
            result = {};
            keys.forEach((k) => {
              if (k in store) result[k] = store[k];
            });
          } else {
            result = { ...keys };
            Object.keys(keys).forEach((k) => {
              if (k in store) result[k] = store[k];
            });
          }
          setTimeout(() => callback(result), 0);
        },
        set(items, callback) {
          const changes = {};
          Object.entries(items).forEach(([key, value]) => {
            changes[key] = { oldValue: store[key], newValue: value };
            store[key] = value;
          });
          setTimeout(() => {
            changeListeners.forEach((fn) => fn(changes, 'local'));
            callback?.();
          }, 0);
        },
      },
      onChanged: {
        addListener(fn) {
          changeListeners.push(fn);
        },
      },
    },
    runtime: {
      getURL: (p) => `chrome-extension://test/${p}`,
      getManifest: () => ({ version: 'test' }),
    },
    i18n: {
      getMessage: getMessage || ((key) => key),
    },
  };

  return { chrome, store, changeListeners };
}

async function bootPlayer(options = {}) {
  const { document, documentElement, body } = createFakeDocument();
  const { chrome, store, changeListeners } = createChrome(options);

  FakeWaveSurfer.instances = [];
  FakeAudioContext.instances = [];
  FakeWaveSurfer.defaultLoadMode = options.loadMode || 'auto';

  const windowHandlers = new Map();
  const window = {
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener(type, handler) {
      if (!windowHandlers.has(type)) windowHandlers.set(type, new Set());
      windowHandlers.get(type).add(handler);
    },
    removeEventListener(type, handler) {
      windowHandlers.get(type)?.delete(handler);
    },
    open() {},
  };

  const sandbox = {
    document,
    window,
    navigator: {
      userAgentData: { platform: 'Windows' },
      platform: 'Win32',
    },
    chrome,
    WaveSurfer: {
      create: (opts) => new FakeWaveSurfer(opts),
    },
    AudioContext: FakeAudioContext,
    fetch: options.fetch || (async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'audio/mpeg' },
    })),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    console: {
      ...console,
      debug: () => {},
    },
    Promise,
    URL,
    AbortController,
  };
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(CONTENT_SOURCE, sandbox, { filename: CONTENT_PATH });

  // content.js bootstraps through initCachedPS().then(...) and only registers the
  // click interceptor after its async settings load. Wait for a deterministic
  // ready state instead of guessing a timeout.
  let playerBox = null;
  for (let i = 0; i < 200; i++) {
    await tick(1);
    playerBox = findByClass(body, 'player-box');
    const clickHandlers = document.listeners.get('click');
    if (playerBox && clickHandlers && clickHandlers.size > 0) break;
  }
  if (!playerBox) throw new Error('player-box was not mounted');
  if (!document.listeners.get('click')?.size) throw new Error('link interception not installed');

  const find = (cls) => findByClass(body, cls);

  const api = {
    document,
    body,
    playerBox,
    store,
    windowHandlers,
    wavesurfers: () => FakeWaveSurfer.instances,
    audioContexts: () => FakeAudioContext.instances,
    activeWaveSurfer: () => FakeWaveSurfer.instances.find((ws) => !ws.destroyed) || null,

    /** Simulate a user click on an <a href> inside the Sheets document. */
    async clickLink(href) {
      const anchor = new FakeElement('a');
      anchor.setAttribute('href', href);
      anchor.href = href;
      document.dispatch('click', {
        type: 'click',
        target: anchor,
        preventDefault() {},
        stopPropagation() {},
        stopImmediatePropagation() {},
      });
      await tick(10);
    },

    clickClose() {
      const closeBtn = find('close-btn');
      closeBtn.dispatch('click', { target: closeBtn });
    },

    pressKey(init) {
      document.dispatch('keydown', {
        type: 'keydown',
        key: '',
        code: '',
        ctrlKey: false,
        altKey: false,
        preventDefault() {},
        stopPropagation() {},
        stopImmediatePropagation() {},
        ...init,
      });
    },

    clickSpeed(speed) {
      const option = findByDataset(body, 'speed', String(speed));
      if (!option) throw new Error(`speed option ${speed} not found`);
      option.dispatch('click', { target: option, stopPropagation() {} });
    },

    /** Drag the volume bar to a normalized slider position (0..1). */
    setSliderPosition(pos) {
      const bar = find('volume-bar');
      bar.dispatch('mousedown', {
        target: bar,
        clientY: (1 - pos) * 100,
        preventDefault() {},
        stopPropagation() {},
      });
    },

    async setBoost(enabled) {
      store.boostEnabled = enabled;
      const changes = { boostEnabled: { oldValue: !enabled, newValue: enabled } };
      changeListeners.forEach((fn) => fn(changes, 'local'));
      await tick(0);
    },

    async setPlaybackMode(mode) {
      store.playbackMode = mode;
      const changes = { playbackMode: { oldValue: 'pause', newValue: mode } };
      changeListeners.forEach((fn) => fn(changes, 'local'));
      await tick(0);
    },

    volumeLevelHeight() {
      return find('volume-level').style.height;
    },

    errorCount() {
      return countByClass(body, 'wavesurfer-error');
    },

    loadingCount() {
      return countByClass(body, 'wavesurfer-loading');
    },

    tick,
  };

  return api;
}

function findByClass(root, cls) {
  if (root.classList?.contains(cls)) return root;
  for (const child of root.children) {
    const hit = findByClass(child, cls);
    if (hit) return hit;
  }
  return null;
}

function countByClass(root, cls) {
  let n = root.classList?.contains(cls) ? 1 : 0;
  for (const child of root.children) n += countByClass(child, cls);
  return n;
}

function findByDataset(root, key, value) {
  if (root.dataset && String(root.dataset[key]) === String(value)) return root;
  for (const child of root.children) {
    const hit = findByDataset(child, key, value);
    if (hit) return hit;
  }
  return null;
}

module.exports = {
  bootPlayer,
  FakeWaveSurfer,
  FakeAudioContext,
  tick,
};
