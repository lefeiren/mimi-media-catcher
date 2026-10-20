const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Core = require('../shared/core.js');

const source = fs.readFileSync(path.join(__dirname, '../content/bridge.js'), 'utf8');

function setup(options = {}) {
  const effects = { queries: 0, observers: 0, timers: 0, captures: 0 };
  const listeners = {};
  let onMessage;
  class Element {
    constructor(tag) { this.tagName = tag.toUpperCase(); this.style = {}; this.children = []; this.handlers = {}; this.className = ''; this.isConnected = true; }
    setAttribute(name, value) { this[name] = value; }
    getAttribute(name) { return this[name] || ''; }
    addEventListener(name, fn) { this.handlers[name] = fn; }
    appendChild(child) { this.children.push(child); child.parentElement = this; return child; }
    querySelector(selector) { return this.children.find(child => selector === 'button' ? child.tagName === 'BUTTON' : child.className === selector.slice(1)) || null; }
    remove() { this.isConnected = false; if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this); }
    getBoundingClientRect() { return { top: 20, left: 100, right: 500, bottom: 620, width: 400, height: 600 }; }
  }
  const html = new Element('html');
  const document = {
    documentElement: html,
    body: new Element('body'),
    addEventListener(name, fn) { listeners[name] = fn; },
    createElement(tag) { return new Element(tag); },
    createElementNS(ns, tag) { return new Element(tag); },
    querySelectorAll(selector) { effects.queries++; return selector === '.mimi-dl-v2-wrap' ? html.children.filter(child => child.className === 'mimi-dl-v2-wrap') : []; }
  };
  const context = {
    MimiCore: Core, URL, document, location: new URL('https://www.tiktok.com/foryou'), innerWidth: 1200, innerHeight: 800,
    addEventListener() {},
    setTimeout() { effects.timers++; }, clearTimeout() {}, requestAnimationFrame(fn) { fn(); return 1; },
    getComputedStyle() { throw new Error('TikTok player container style must not be read/changed'); },
    MutationObserver: class { constructor() { effects.observers++; } observe() {} },
    chrome: {
      storage: { local: { get(defaults, cb) { cb(defaults); } }, onChanged: { addListener() {} } },
      runtime: {
        onMessage: { addListener(fn) { onMessage = fn; } },
        async sendMessage(message) {
          assert.equal(message.type, 'tiktok_capture'); effects.captures++;
          if (options.captureGate) await options.captureGate;
          return { ok: true, payload: { site: 'tiktok', siteName: 'TikTok', pageUrl: context.location.href, route: 'home', items: [], ver: Core.VERSION } };
        }
      }
    }
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(source, context);
  const video = () => { const v = new Element('video'); const host = new Element('div'); host.appendChild(v); return v; };
  return { effects, listeners, html, onMessage, video };
}

test('idle TikTok bridge never scans the document, observes mutations, or captures data', () => {
  const { effects } = setup();
  assert.deepEqual(effects, { queries: 0, observers: 0, timers: 0, captures: 0 });
});

test('playing events maintain one floating control without changing the player container', () => {
  const { effects, listeners, html, video } = setup();
  const first = video(), next = video();
  listeners.playing({ target: first });
  listeners.playing({ target: first });
  listeners.playing({ target: next });
  assert.equal(html.children.length, 1);
  assert.equal(html.children[0].style.position, 'fixed');
  assert.deepEqual(first.parentElement.style, {});
  assert.deepEqual(next.parentElement.style, {});
  assert.equal(effects.captures, 0);
  assert.equal(effects.queries, 0);
});

test('opening the extension requests one capture and returns a current snapshot asynchronously', async () => {
  const { effects, onMessage } = setup();
  const payload = await new Promise(resolve => {
    assert.equal(onMessage({ type: 'get_items' }, {}, resolve), true);
  });
  assert.equal(payload.site, 'tiktok');
  assert.equal(effects.captures, 1);
  assert.equal(effects.observers, 0);
  assert.equal(effects.timers, 0);
});

test('synthetic floating clicks do not trigger capture or download', async () => {
  const { effects, listeners, html, video } = setup();
  listeners.playing({ target: video() });
  await html.children[0].children[0].handlers.click({ isTrusted: false });
  assert.equal(effects.captures, 0);
});

test('closing a loading menu prevents late capture results from reopening it', async () => {
  let release;
  const captureGate = new Promise(resolve => { release = resolve; });
  const { listeners, html, video } = setup({ captureGate });
  listeners.playing({ target: video() });
  const wrap = html.children[0];
  const click = wrap.children[0].handlers.click({ isTrusted: true, preventDefault() {}, stopPropagation() {} });
  const menu = wrap.querySelector('.mimi-dl-v2-menu');
  assert.ok(menu);
  menu.remove();
  release();
  await click;
  assert.equal(wrap.querySelector('.mimi-dl-v2-menu'), null);
});

test('replacing the playing video discards an in-flight floating menu result', async () => {
  let release;
  const captureGate = new Promise(resolve => { release = resolve; });
  const { listeners, html, video } = setup({ captureGate });
  listeners.playing({ target: video() });
  const previous = html.children[0];
  const click = previous.children[0].handlers.click({ isTrusted: true, preventDefault() {}, stopPropagation() {} });
  listeners.playing({ target: video() });
  release();
  await click;
  assert.equal(previous.isConnected, false);
  assert.equal(html.children.length, 1);
  assert.equal(html.children[0].querySelector('.mimi-dl-v2-menu'), null);
});
