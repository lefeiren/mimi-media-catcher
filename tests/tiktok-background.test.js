const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Core = require('../shared/core.js');

function setup(options = {}) {
  let listener, calls = 0;
  const url = 'https://www.tiktok.com/foryou';
  const context = {
    self: { MimiCore: Core }, importScripts() {}, URL,
    chrome: {
      runtime: { id: 'mimi', getURL: () => 'chrome-extension://mimi/', onMessage: { addListener(fn) { listener = fn; } } },
      tabs: { async get() { return { id: 7, url: options.navigated && calls ? 'https://x.com/home' : url }; } },
      scripting: { async executeScript(request) {
        calls++;
        assert.equal(request.world, 'MAIN');
        assert.deepEqual(Array.from(request.target.frameIds), [0]);
        return [{ result: { site: 'tiktok', pageUrl: url, items: [] } }];
      } }
    }
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8'), context);
  const sender = { id: 'mimi', frameId: 0, url, tab: { id: 7, url } };
  const send = who => new Promise(resolve => listener({ type: 'tiktok_capture' }, who, resolve));
  return { send, sender, calls: () => calls };
}

test('only the trusted TikTok top frame can request MAIN capture', async () => {
  const s = setup();
  for (const sender of [
    { ...s.sender, id: 'other-extension' },
    { ...s.sender, frameId: 3 },
    { ...s.sender, url: 'https://evil.test/' },
    { ...s.sender, tab: { id: 7, url: 'https://x.com/home' } }
  ]) assert.equal((await s.send(sender)).ok, false);
  assert.equal(s.calls(), 0);
  assert.equal((await s.send(s.sender)).ok, true);
  assert.equal(s.calls(), 1);
});

test('concurrent popup and floating requests share one capture', async () => {
  const s = setup();
  const results = await Promise.all([s.send(s.sender), s.send(s.sender)]);
  assert.equal(results.every(result => result.ok), true);
  assert.equal(s.calls(), 1);
});

test('capture results are rejected if the tab navigates during execution', async () => {
  const s = setup({ navigated: true });
  const result = await s.send(s.sender);
  assert.equal(result.ok, false);
  assert.match(result.error, /页面已切换/);
});
