const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const tick = () => new Promise(resolve => setImmediate(resolve));
const video = id => ({
  id, title: 'video-' + id,
  videos: [{ url: 'https://v16.tiktokcdn.com/' + id + '.mp4?sig=first', label: '720p', width: 720, height: 1280 }]
});
const profile = {
  site: 'tiktok', siteName: 'TikTok', pageUrl: 'https://www.tiktok.com/@person',
  items: [video('100000001'), { id: '100000002', title: 'photo', pageUrl: 'https://www.tiktok.com/@person/photo/100000002' }]
};

// Run the scripts in their HTML order against an inert DOM and a fake extension.
function createUI(name, page) {
  class Element {
    constructor() {
      this.children = []; this.style = {}; this.dataset = {};
      const classes = new Set();
      this.classList = { contains: c => classes.has(c), add: c => classes.add(c), remove: c => classes.delete(c) };
    }
    set textContent(s) { this.text = s; this.children = []; }
    get textContent() { return (this.text || '') + this.children.map(child => child.textContent).join(''); }
    set innerHTML(html) { this.textContent = html; }
    appendChild(el) { this.children.push(el); return el; }
    append(...els) { this.children.push(...els); }
    replaceChildren(...els) { this.text = ''; this.children = els; }
    setAttribute(key, value) { this[key] = value; }
    click() { return this.onclick?.({ target: this }); }
    all() { return [this, ...this.children.flatMap(el => el.all())]; }
  }
  const read = (...segments) => fs.readFileSync(path.join(__dirname, '..', name, ...segments), 'utf8');
  const html = read(name + '.html');
  const ids = Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => [id, new Element()]));
  ids['pane-batch']?.classList.add('hidden');
  const document = {
    getElementById: id => ids[id],
    createElement: () => new Element(),
    querySelectorAll: s => Object.values(ids).flatMap(e => e.all()).filter(el => el.className === s.slice(1))
  };
  const listeners = {}, sent = [], state = { id: 7, page };
  const hook = key => ({ addListener(fn) { listeners[key] = fn; } });
  const ctx = {
    URL, document, setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {},
    navigator: { clipboard: { async writeText(text) { state.copied = text; } } },
    chrome: {
      runtime: {
        id: 'local', getManifest: () => ({ version: ctx.MimiCore.VERSION }), onMessage: hook('message'),
        async sendMessage(msg) { sent.push(msg); return { ok: true, jobId: 'next' }; }
      },
      tabs: {
        onUpdated: hook('updated'), onActivated: hook('activated'),
        async query() { return [{ id: state.id, windowId: 2, url: state.page?.pageUrl }]; },
        async sendMessage(id, msg) {
          if (msg.type === 'youtube_save') { sent.push(msg); return { ok: true }; }
          return state.page;
        }
      },
      storage: { local: { async get(key, cb) { if (cb) cb(key); return { mimi_batch: state.job }; } }, onChanged: hook('storage') }
    }
  };
  vm.createContext(ctx);
  for (const [, file] of html.matchAll(/<script src="([^"]+)"/g)) vm.runInContext(read(file), ctx, { filename: file });
  const buttons = id => ids[id].all().filter(el => el.onclick && el.className?.includes('dl'));
  return { ids, ctx, state, listeners, sent, buttons, checks: () => document.querySelectorAll(name === 'popup' ? '.item-check' : '.sp-check') };
}

for (const name of ['popup', 'sidepanel']) {
  const side = name === 'sidepanel';
  test(name + ' submits every selected item, including unresolved TikTok links', async () => {
    const { ids, sent, checks } = createUI(name, profile);
    await tick();
    if (!side) await ids['tab-batch'].click();
    await tick();
    assert.equal(checks().length, 2);
    ids[side ? 'sp-sel-all' : 'sel-all'].onchange({ target: { checked: true } });
    await ids[side ? 'sp-dl' : 'btn-dl-selected'].click();
    const batch = sent.find(m => m.type === 'download_many');
    assert.equal(batch.items.length, 2);
    assert.equal(batch.items[0].url, profile.items[0].videos[0].url);
    assert.equal(batch.items[1].pageUrl, profile.items[1].pageUrl);
    assert.equal(batch.items[1].id, '100000002');
  });

  test(name + ' tracks storage updates across jobs, marks failures and retries by job ID', async () => {
    const { ids, sent, listeners } = createUI(name, profile);
    await tick();
    assert.ok(sent.some(m => m.type === 'refresh_batch'));
    ids['job-detail'].open = true;
    const legacy = { id: 'old', total: 1, done: 1, results: [{ status: '成功', url: 'https://cdn.example/raw?secret=x' }] };
    listeners.storage({ mimi_batch: { newValue: legacy } }, 'local');
    assert.doesNotMatch(ids['job-results'].textContent, /secret/);
    const job = { id: 'current', schema: 2, postCount: 2, total: 3, done: 2, succeeded: 1, failed: 1, pending: 1, retryable: 1,
      warnings: ['图集完整性未确认'], results: [{ status: '失败: 中断', url: 'douyin / 1001' }] };
    listeners.storage({ mimi_batch: { newValue: job } }, 'local');
    assert.match(ids['job-summary'].textContent, /2 个作品.*成功 1.*失败 1.*待确认 1/);
    assert.match(ids['job-results'].textContent, /图集完整性未确认.*douyin \/ 1001/);
    await ids['job-retry'].click();
    assert.equal(sent.find(m => m.type === 'retry_batch').jobId, 'current');
  });
}

test('popup never falls back to another post when the target is late or playback changes', async () => {
  const detail = { ...profile, pageUrl: profile.pageUrl + '/video/100000002', activeItemId: '100000002',
    items: [{ ...profile.items[0], source: 'detail' }] };
  const { ctx, buttons, sent, state } = createUI('popup', detail);
  await tick();
  await vm.runInContext('loadPage(3)', ctx);
  assert.equal(buttons('list').length, 0);
  state.page = { ...detail, activeItemId: '100000001' };
  await vm.runInContext('loadPage(3)', ctx);
  assert.equal(buttons('list').length, 0);
  state.page = { ...detail, items: [video('100000002')] };
  await vm.runInContext('loadPage()', ctx);
  const [button] = buttons('list');
  state.page = detail;
  await button.click();
  assert.ok(!sent.find(m => m.type === 'download'));
});

test('popup re-reads the selected X media address at click time', async () => {
  const tweet = { ...video('123:1'), tweetId: '123' };
  const { state, buttons, sent } = createUI('popup', { site: 'x', siteName: 'X', pageUrl: 'https://x.com/me/status/123',
    items: [tweet, { ...video('123:2'), tweetId: '123' }], activeItemId: '123:1' });
  await tick();
  const addr = 'https://video.twimg.com/a.mp4?sig=second';
  state.page = { ...state.page, items: [{ ...tweet, videos: [{ ...tweet.videos[0], url: addr }] }] };
  await buttons('list')[0].click();
  assert.equal(sent.find(m => m.type === 'download').url, addr);
});

test('sidepanel retains selections by post ID on refresh and clears them on tab change', async () => {
  const page = { ...profile, site: 'douyin', pageUrl: 'https://www.douyin.com/user/me', items: [video('1'), video('2')] };
  const { checks, state, listeners } = createUI('sidepanel', page);
  await tick();
  checks()[0].checked = true;
  checks()[0].onchange({ target: checks()[0] });
  listeners.message({ type: 'mimi_items', ...page, items: [video('2'), video('1')] },
    { id: 'local', tab: { id: 7, url: page.pageUrl }, frameId: 0 });
  await tick();
  assert.ok(!checks()[0].checked && checks()[1].checked);
  state.page = null;
  state.id = 8;
  listeners.activated({ windowId: 2, tabId: 8 });
  await tick();
  assert.equal(checks().length, 0);
});

test('diagnostics omit URL queries, API secrets, usernames and titles', async () => {
  const page = { ...profile, pageUrl: profile.pageUrl + '?xsec_token=abc', route: 'tiktok:user:person',
    stats: { lastUrls: ['secret.example/abc?token=abc'] }, items: [{ ...video('123'), title: 'NotForSharing' }] };
  const { state, ids } = createUI('popup', page);
  await tick();
  await ids['btn-diag-copy'].click();
  assert.doesNotMatch(state.copied, /person|secret|abc|token|NotForSharing/);
});

test('pagination keeps the complete selection across 250 works and renders 50 at once', async () => {
  const items = Array.from({ length: 250 }, (_, i) => video('10000' + i));
  const { ids, checks, sent } = createUI('popup', { ...profile, items });
  await tick();
  await ids['tab-batch'].click();
  assert.equal(checks().length, 50);
  ids['sel-all'].onchange({ target: { checked: true } });
  ids['batch-next'].click();
  assert.ok(checks().every(cb => cb.checked));
  assert.match(ids['batch-count'].textContent, /51–100.*250/);
  checks()[0].checked = false;
  checks()[0].onchange();
  ids['batch-prev'].click();
  await ids['btn-dl-selected'].click();
  const batch = sent.find(m => m.type === 'download_many');
  assert.equal(batch.items.length, 249);
  assert.ok(!batch.items.some(it => it.id === items[50].id));
  assert.equal(batch.items.at(-1).id, items.at(-1).id);
});

test('incomplete gallery is marked and passed as a detail link, never submitted as the first photo only', async () => {
  const pageUrl = 'https://www.xiaohongshu.com/explore/current2?xsec_token=fixture';
  const gallery = { id: 'current2', pageUrl, imageCount: 3, images: [{ url: 'https://image.xhscdn.com/first.jpg' }] };
  const { ids, buttons, sent } = createUI('sidepanel', {
    site: 'xhs', siteName: '小红书', pageUrl: 'https://www.xiaohongshu.com/user/profile/one', items: [gallery]
  });
  await tick();
  assert.match(ids['sp-list'].textContent, /1 \/ 3/);
  await buttons('sp-list')[0].click();
  const batch = sent.find(m => m.type === 'download_many');
  assert.equal(batch.items[0].pageUrl, pageUrl);
  assert.equal(batch.items[0].url, undefined);
});

test('YouTube Shorts uses the tab save flow, never the generic downloader', async () => {
  const id = 'example_123';
  const page = { site: 'youtube', siteName: 'YouTube', activeItemId: id, pageUrl: 'https://www.youtube.com/shorts/' + id,
    items: [{ id, title: 'Shorts', videos: [{ label: '720p', itag: 136 }] }] };
  const { buttons, sent, ids } = createUI('popup', page);
  await tick();
  await buttons('list')[0].click();
  assert.equal(ids['tab-batch'].style.display, 'none');
  assert.equal(sent.find(m => m.type === 'youtube_save').itag, 136);
  assert.ok(!sent.some(m => m.type === 'download'));
});

test('same tab navigation or a changed profile invalidates old selection', async () => {
  const { state, checks, ids, sent } = createUI('sidepanel', profile);
  await tick();
  checks()[0].checked = true;
  checks()[0].onchange();
  state.page = { ...profile, pageUrl: profile.pageUrl + '2' };
  await ids['sp-dl'].click();
  assert.match(ids['sp-dl'].textContent, /重新抓取/);
  assert.ok(!sent.some(m => m.type === 'download_many'));
});

test('an unrelated finished batch stays out of the X popup', async () => {
  const { ids, listeners } = createUI('popup', { site: 'x', siteName: 'X', pageUrl: 'https://x.com/home', items: [] });
  await tick();
  const job = { id: 'a', schema: 2, total: 1, done: 1, succeeded: 1, results: [{ status: '成功', url: 'douyin / 0001' }] };
  listeners.storage({ mimi_batch: { newValue: job } }, 'local');
  assert.equal(ids['job-panel'].hidden, true);
  listeners.storage({ mimi_batch: { newValue: { ...job, running: true } } }, 'local');
  assert.equal(ids['job-panel'].hidden, false);
});
