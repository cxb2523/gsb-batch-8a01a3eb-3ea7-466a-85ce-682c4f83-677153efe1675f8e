'use strict';

/**
 * Minimal fake browser surface used to execute extension/content.js under Node.
 * Everything here is intentionally hand-written (no jsdom) so the lifecycle
 * tests can run in CI without network access or extra dependencies.
 */

class FakeClassList {
  #set = new Set();

  [Symbol.iterator]() {
    return this.#set.values();
  }

  add(...names) {
    names.forEach((n) => this.#set.add(n));
  }

  remove(...names) {
    names.forEach((n) => this.#set.delete(n));
  }

  toggle(name, force) {
    const on = force === undefined ? !this.#set.has(name) : Boolean(force);
    if (on) this.#set.add(name);
    else this.#set.delete(name);
    return on;
  }

  contains(name) {
    return this.#set.has(name);
  }
}

class FakeElement {
  constructor(tagName = 'div') {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this._className = '';
    this.dataset = {};
    this.style = {};
    this.textContent = '';
    this.listeners = new Map();
    this.attributes = new Map();
    this.classList = new FakeClassList();
    this.isConnected = true;
    this.offsetWidth = 520;
    this.offsetHeight = 60;
  }

  get className() {
    return [...this.classList].join(' ');
  }

  set className(value) {
    this.classList = new FakeClassList();
    String(value)
      .split(/\s+/)
      .filter(Boolean)
      .forEach((cls) => this.classList.add(cls));
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  append(...nodes) {
    nodes.forEach((n) => this.appendChild(n));
  }

  remove() {
    if (this.parentNode) {
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
    this.isConnected = false;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  set onclick(fn) {
    this._onclick = fn;
  }

  get onclick() {
    return this._onclick;
  }

  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(handler);
  }

  removeEventListener(type, handler) {
    this.listeners.get(type)?.delete(handler);
  }

  dispatch(type, event = {}) {
    const evt = { type, target: this, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...event };
    for (const handler of this.listeners.get(type) || []) handler(evt);
    return evt;
  }

  querySelectorAll(selector) {
    return collect(this, (el) => matches(el, selector));
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  closest(selector) {
    let node = this;
    while (node) {
      if (matches(node, selector)) return node;
      node = node.parentNode;
    }
    return null;
  }

  getBoundingClientRect() {
    const width = Number.parseFloat(this.style.width) || this.offsetWidth;
    const height = Number.parseFloat(this.style.height) || this.offsetHeight;
    return { top: 0, left: 0, right: width, bottom: height, width, height };
  }
}

function collect(root, predicate, out = []) {
  for (const child of root.children) {
    if (predicate(child)) out.push(child);
    collect(child, predicate, out);
  }
  return out;
}

function matches(el, selector) {
  const single = selector.trim();
  if (single.startsWith('.')) return el.classList.contains(single.slice(1));
  if (single.startsWith('#')) return el.getAttribute('id') === single.slice(1);
  if (single.includes('[')) return true; // attribute selectors: always match in tests
  const [, cls] = single.split('.');
  return cls ? el.classList.contains(cls) : el.tagName === single.toUpperCase();
}

class WaveSurferEvents {
  constructor() {
    this.listeners = new Map();
  }

  on(name, handler, options) {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name).add(handler);
    if (options?.once) {
      const off = () => {
        this.listeners.get(name)?.delete(handler);
        this.listeners.get(name)?.delete(off);
      };
      this.listeners.get(name).add(off);
      return off;
    }
    return () => this.listeners.get(name)?.delete(handler);
  }

  once(name, handler) {
    return this.on(name, handler, { once: true });
  }

  un(name, handler) {
    this.listeners.get(name)?.delete(handler);
  }

  emit(name, ...args) {
    for (const handler of [...(this.listeners.get(name) || [])]) handler(...args);
  }
}

let mediaElementCounter = 0;

class FakeMediaElement {
  constructor() {
    this.id = `media-${++mediaElementCounter}`;
    this.src = '';
    this.volume = 1;
    this.playbackRate = 1;
    this.paused = true;
    this.ended = false;
    this.currentTime = 0;
    this.duration = 100;
    this.removed = false;
    this.pendingSrc = null;
    this.removalCount = 0;
  }

  load() {}

  pause() {
    this.paused = true;
  }

  play() {
    this.paused = false;
    return Promise.resolve();
  }

  remove() {
    this.removed = true;
    this.removalCount++;
  }
}

class FakeWaveSurfer extends WaveSurferEvents {
  constructor(options = {}) {
    super();
    this.options = options;
    this.container = options.container || null;
    this.media = new FakeMediaElement();
    this.destroyed = false;
    this.stopCalls = 0;
    this.setOptionsCalls = 0;
    this.playCalls = 0;
    this.pauseCalls = 0;
    // Controls `load()` timing: 'manual' => never auto-settles.
    this.loadMode = FakeWaveSurfer.defaultLoadMode;
    this.unresolvedLoads = 0;
    FakeWaveSurfer.instances.push(this);
  }

  getMediaElement() {
    return this.media;
  }

  setVolume(value) {
    this.media.volume = value;
  }

  getVolume() {
    return this.media.volume;
  }

  setPlaybackRate(value) {
    this.media.playbackRate = value;
  }

  getPlaybackRate() {
    return this.media.playbackRate;
  }

  isPlaying() {
    return !this.media.paused && !this.media.ended;
  }

  play() {
    this.playCalls++;
    this.media.paused = false;
    this.emit('play');
    return Promise.resolve();
  }

  pause() {
    this.pauseCalls++;
    this.media.paused = true;
    this.emit('pause');
  }

  playPause() {
    if (this.isPlaying()) this.pause();
    else this.play();
  }

  stop() {
    this.stopCalls++;
    this.media.paused = true;
  }

  seekTo(ratio) {
    this.media.currentTime = ratio * this.getDuration();
  }

  skip(offset) {
    this.media.currentTime += offset;
  }

  getDuration() {
    return this.media.duration;
  }

  getCurrentTime() {
    return this.media.currentTime;
  }

  setOptions() {
    this.setOptionsCalls++;
  }

  async load(url) {
    this.media.src = url;
    this.unresolvedLoads++;
    if (this.loadMode === 'auto') {
      await Promise.resolve();
      this.resolveReady();
    } else if (this.loadMode === 'error') {
      await Promise.resolve();
      this.emitError();
    }
  }

  // Resolve a previously-started load with a `ready` event unless the instance
  // has been destroyed in the meantime (mirroring an in-flight decode).
  resolveReady() {
    if (this.destroyed || this.unresolvedLoads === 0) return;
    this.unresolvedLoads--;
    this.emit('ready', this.getDuration());
  }

  emitError(error = new Error('load failed')) {
    if (this.unresolvedLoads > 0) this.unresolvedLoads--;
    this.emit('error', error);
  }

  destroy() {
    this.destroyed = true;
    this.media.remove();
    this.destroyCount = (this.destroyCount || 0) + 1;
  }
}

FakeWaveSurfer.instances = [];
FakeWaveSurfer.defaultLoadMode = 'auto';

class FakeAudioParam {
  constructor(value = 1) {
    this.value = value;
    this.events = [];
  }

  setTargetAtTime(value, startTime, timeConstant) {
    this.events.push({ value, startTime, timeConstant });
    this.value = value;
    return this;
  }
}

class FakeGainNode {
  constructor(context) {
    this.context = context;
    this.gain = new FakeAudioParam(1);
    this.connections = [];
    this.disconnectCalls = 0;
  }

  connect(node) {
    this.connections.push(node);
    return node;
  }

  disconnect() {
    this.disconnectCalls++;
    this.connections = [];
  }
}

class FakeSourceNode {
  constructor(mediaElement) {
    this.mediaElement = mediaElement;
    this.connections = [];
    this.disconnectCalls = 0;
  }

  connect(node) {
    this.connections.push(node);
    return node;
  }

  disconnect() {
    this.disconnectCalls++;
    this.connections = [];
  }
}

class FakeAudioContext {
  constructor() {
    this.state = 'running';
    this.currentTime = 0;
    this.destination = { name: 'destination' };
    this.gainNodes = [];
    this.sources = [];
    this.closed = false;
    this.closeCalls = 0;
    this.resumeCalls = 0;
    FakeAudioContext.instances.push(this);
  }

  createGain() {
    const node = new FakeGainNode(this);
    this.gainNodes.push(node);
    return node;
  }

  createMediaElementSource(mediaElement) {
    if (mediaElement.__source) {
      throw new Error('InvalidStateError: media element already connected');
    }
    const source = new FakeSourceNode(mediaElement);
    mediaElement.__source = source;
    this.sources.push(source);
    return source;
  }

  resume() {
    this.resumeCalls++;
    this.state = 'running';
    return Promise.resolve();
  }

  close() {
    this.closeCalls++;
    this.state = 'closed';
    this.closed = true;
    return Promise.resolve();
  }
}

FakeAudioContext.instances = [];

function createFakeDocument() {
  const documentElement = new FakeElement('html');
  const body = new FakeElement('body');
  documentElement.appendChild(body);

  const document = {
    body,
    documentElement,
    listeners: new Map(),
    createElement: (tag) => new FakeElement(tag),
    addEventListener(type, handler) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(handler);
    },
    removeEventListener(type, handler) {
      this.listeners.get(type)?.delete(handler);
    },
    dispatch(type, event) {
      for (const handler of [...(this.listeners.get(type) || [])]) handler(event);
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };

  return { document, documentElement, body };
}

module.exports = {
  FakeElement,
  FakeWaveSurfer,
  FakeAudioContext,
  FakeMediaElement,
  createFakeDocument,
};
