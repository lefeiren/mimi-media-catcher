const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const coreSource = fs.readFileSync(path.join(root, 'shared/core.js'), 'utf8');
const injectSource = fs.readFileSync(path.join(root, 'content/inject.js'), 'utf8');

function item(id, ownerId) {
  return {
    id,
    desc: 'TikTok parser fixture',
    author: { uniqueId: ownerId, nickname: ownerId },
    video: {
      width: 1080,
      height: 1920,
      cover: 'https://p16-common-sign.tiktokcdn.com/cover-' + id + '.webp',
      bitrateInfo: [
        { Bitrate: 5000000, CodecType: 'h264', PlayAddr: { Width: 1080, Height: 1920, UrlList: ['https://v16-webapp-prime.tiktok.com/video/' + id + '/1080.mp4'] } },
        { Bitrate: 2500000, CodecType: 'h264', PlayAddr: { Width: 720, Height: 1280, UrlList: ['https://v16-webapp-prime.tiktok.com/video/' + id + '/720.mp4'] } },
        { Bitrate: 900000, CodecType: 'h264', PlayAddr: { Width: 480, Height: 854, UrlList: ['https://v16-webapp-prime.tiktok.com/video/' + id + '/480.mp4'] } }
      ]
    },
    music: { playUrl: 'https://v58.tiktokcdn.com/audio/' + id + '.mp3' }
  };
}

function photoItem(id, ownerId) {
  return {
    id,
    desc: 'TikTok photo fixture',
    author: { uniqueId: ownerId, nickname: ownerId },
    imagePost: {
      title: 'Photo carousel',
      cover: {
        imageWidth: 1080,
        imageHeight: 1440,
        imageURL: { urlList: ['https://p16-sign-sg.tiktokcdn.com/photo/' + id + '/cover.jpeg'] }
      },
      images: [1, 2, 3].map(index => ({
        imageWidth: 1080,
        imageHeight: 1440,
        imageURL: { urlList: ['https://p16-sign-sg.tiktokcdn.com/photo/' + id + '/' + index + '.jpeg'] }
      }))
    },
    music: { playUrl: 'https://v58.tiktokcdn.com/audio/' + id + '.mp3' }
  };
}

function runTikTokPage(pageUrl, items, options = {}) {
  const embedded = JSON.stringify(options.embedded || { __DEFAULT_SCOPE__: { 'webapp.video-detail': { itemInfo: { itemStruct: items } } } });
  const messages = [];
  const effects = { timers: 0, intervals: 0, listeners: 0, posts: 0 };
  const originalFetch = () => {};
  const originalOpen = () => {};
  const originalPush = () => {};
  const page = new URL(pageUrl);
  const document = {
    documentElement: {},
    readyState: 'complete',
    getElementById(id) {
      return id === '__UNIVERSAL_DATA_FOR_REHYDRATION__' ? { textContent: embedded } : null;
    },
    querySelectorAll(selector) { return selector === 'video' ? options.videos || [] : options.links || []; },
    addEventListener() { effects.listeners++; }
  };
  const context = {
    URL,
    document,
    location: page,
    history: { pushState: originalPush, replaceState() {} },
    fetch: originalFetch,
    XMLHttpRequest: { prototype: { open: originalOpen, send() {} } },
    addEventListener() { effects.listeners++; },
    setTimeout(fn) { effects.timers++; fn(); return 1; },
    clearTimeout() {},
    setInterval() { effects.intervals++; return 1; },
    postMessage(payload) { effects.posts++; messages.push(payload); },
    SIGI_STATE: options.state
  };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(coreSource, context, { filename: 'shared/core.js' });
  const payload = vm.runInContext(injectSource, context, { filename: 'content/inject.js' });
  assert.equal(context.fetch, originalFetch);
  assert.equal(context.XMLHttpRequest.prototype.open, originalOpen);
  assert.equal(context.history.pushState, originalPush);
  assert.deepEqual(effects, { timers: 0, intervals: 0, listeners: 0, posts: 0 });
  return payload;
}

test('parses TikTok embedded data with three qualities, cover and audio', () => {
  const payload = runTikTokPage(
    'https://www.tiktok.com/@creator/video/7412345678901234567',
    item('7412345678901234567', 'creator')
  );
  assert.equal(payload.site, 'tiktok');
  assert.equal(payload.route, 'video');
  assert.equal(payload.items.length, 1);
  assert.equal(payload.items[0].ownerId, 'creator');
  assert.deepEqual(Array.from(payload.items[0].videos, video => video.label), ['1080p · 高清', '720p · 标清', '480p · 流畅']);
  assert.match(payload.items[0].thumb, /tiktokcdn\.com/);
  assert.equal(payload.items[0].audios.length, 1);
});

test('keeps only the current TikTok creator on a profile page', () => {
  const payload = runTikTokPage('https://www.tiktok.com/@creator', [
    item('7412345678901234567', 'creator'),
    item('7412345678901234568', 'previous-page-owner')
  ]);
  assert.equal(payload.route, 'user');
  assert.deepEqual(Array.from(payload.items, entry => entry.ownerId), ['creator']);
});

test('parses a TikTok photo post and keeps every carousel image', () => {
  const payload = runTikTokPage(
    'https://www.tiktok.com/@creator/photo/7478990063938833682',
    photoItem('7478990063938833682', 'creator')
  );
  assert.equal(payload.route, 'video');
  assert.equal(payload.items.length, 1);
  assert.equal(payload.items[0].videos.length, 0);
  assert.equal(payload.items[0].images.length, 3);
  assert.match(payload.items[0].images[2].url, /\/3\.jpeg$/);
  assert.equal(payload.items[0].audios.length, 1);
});

test('does not traverse unrelated application state or run permanent hooks', () => {
  const state = { ItemModule: { one: item('7412345678901234567', 'creator') } };
  Object.defineProperty(state, 'unrelatedStore', { enumerable: true, get() { throw new Error('must not visit unrelated stores'); } });
  const payload = runTikTokPage('https://www.tiktok.com/@creator', [], { state });
  assert.equal(payload.items.length, 1);
  assert.equal(payload.stats.errors, 0);
});

test('reads the current SPA video from bounded React props and ignores sibling posts', () => {
  const id = '7412345678901234567';
  const current = item(id, 'creator');
  const video = {
    __reactFiber$test: { memoizedProps: { item: current }, return: null },
    getAttribute(name) { return name === 'data-video-id' ? id : ''; },
    parentElement: null,
    paused: false
  };
  const payload = runTikTokPage('https://www.tiktok.com/foryou', [], { videos: [video] });
  assert.equal(payload.items.length, 1);
  assert.equal(payload.items[0].id, id);
  assert.equal(payload.items[0].source, 'detail');
});

test('keeps only exact detail IDs when embedded state contains recommendations', () => {
  const payload = runTikTokPage('https://www.tiktok.com/@creator/video/7412345678901234567', [
    item('7412345678901234568', 'other'), item('7412345678901234567', 'creator')
  ]);
  assert.deepEqual(Array.from(payload.items, entry => entry.id), ['7412345678901234567']);
});

test('keeps unloaded profile cards as exact links for user-started batch resolution', () => {
  const makeLink = href => ({ getAttribute() { return href; }, textContent: 'Profile card' });
  const payload = runTikTokPage('https://www.tiktok.com/@creator', [], { links: [
    makeLink('/@creator/photo/7412345678901234567'),
    makeLink('/@other/video/7412345678901234568'),
    makeLink('https://tiktok.com.evil.test/@creator/video/7412345678901234569')
  ] });
  assert.equal(payload.items.length, 1);
  assert.equal(payload.items[0].id, '7412345678901234567');
  assert.equal(payload.items[0].pageUrl, 'https://www.tiktok.com/@creator/photo/7412345678901234567');
});

test('parses the live updated-items path and binds the exact native player ID', () => {
  const id = '7412345678901234567';
  const wrapper = { id: 'xgwrapper-0-' + id, getAttribute() { return ''; }, parentElement: null };
  const video = { getAttribute() { return ''; }, parentElement: wrapper, paused: false, currentSrc: 'blob:player' };
  const payload = runTikTokPage('https://www.tiktok.com/foryou', [], {
    embedded: { __DEFAULT_SCOPE__: { 'webapp.updated-items': [item(id, 'creator')] } }, videos: [video]
  });
  assert.equal(payload.items[0].id, id);
  assert.equal(payload.items[0].source, 'detail');
  assert.equal(payload.items[0].videos.length, 3);
});

test('empty exact TikTok detail ignores recommendations and anonymous preloaded videos', () => {
  const page = 'https://www.tiktok.com/@creator/photo/100000002';
  const videos = [{ paused: true, currentSrc: 'https://v16-webapp-prime.tiktok.com/video/other.mp4' }];
  assert.equal(runTikTokPage(page, item('100000001', 'creator'), { videos }).items.length, 0);
});

test('TikTok retains validated backup addresses and reports structured carousel size', () => {
  const clip = item('100000001', 'creator');
  clip.video.bitrateInfo[0].PlayAddr.UrlList.unshift('https://example.org/not-media');
  const payload = runTikTokPage('https://www.tiktok.com/@creator', [clip, photoItem('100000002', 'creator')]);
  assert.equal(payload.items[0].videos.length, 3);
  assert.equal(payload.items[1].imageCount, 3);
  assert.equal(payload.items[1].imagesComplete, true);
});

test('long TikTok profiles retain more than 200 eligible works without persistent hooks', () => {
  const links = Array.from({ length: 250 }, (_, i) => ({ getAttribute() { return '/@creator/photo/' + (100000000 + i); } }));
  const payload = runTikTokPage('https://www.tiktok.com/@creator', [], { links });
  assert.equal(payload.items.length, 250);
  assert.equal(payload.items.at(-1).id, '100000249');
});
