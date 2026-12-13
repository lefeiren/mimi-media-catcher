const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Core = require('../shared/core.js');
require('../shared/youtube.js');
const YT = globalThis.MimiYouTube;
const id = 'YE7VzlLtp-4';
const url = 'https://www.youtube.com/watch?v=' + id;
const media = 'https://rr1.example.googlevideo.com/videoplayback?id=file1&sabr=1';
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

function track(itag, height = 0, codec = 'avc1.4d401f') {
  const base = { itag, bitrate: 100000, lastModified: '123', contentLength: '32000', approxDurationMs: '12000' };
  return height ? { ...base, width: Math.round(16 * height / 9), height, mimeType: 'video/mp4; codecs="' + codec + '"' }
    : { ...base, audioQuality: 'AUDIO_QUALITY_MEDIUM', mimeType: 'audio/mp4; codecs="mp4a.40.2"' };
}

const sample = () => ({ id, media, title: 'Test / video', config: 'AQID', duration: 12,
  formats: [track(137, 1080), track(136, 720), track(135, 480), track(134, 360), track(133, 240), track(140)] });

test('YouTube IDs are exact, support Shorts, and cannot come from a related page or ambiguous URL', () => {
  for (const page of [url + '&t=8', 'https://youtube.com/shorts/' + id, 'https://youtu.be/' + id,
    'https://m.youtube.com/watch?v=' + id, 'https://www.youtube.com/embed/' + id]) {
    assert.equal(YT.videoId(page), id);
    assert.equal(Core.extractContentId(page, 'youtube'), id);
  }
  for (const page of [url + '1', url + '&v=' + id, 'https://www.youtube.com/?v=' + id,
    url.replace('https:', 'http:'), url.replace('www.', 'www.youtube.com@evil.'), url.replace('youtube.com', 'youtube.com.evil.test')]) {
    assert.equal(YT.videoId(page), '');
    assert.equal(Core.extractContentId(page, 'youtube'), '');
  }
});

test('only exact HTTPS video playback endpoints and fixed YouTube thumbnails are accepted', () => {
  assert.ok(YT.validMedia(media));
  for (const bad of [media.replace('https:', 'http:'), media.replace('com/', 'com:8443/'),
    media.replace('com/', 'com.evil.test/'), media.replace('rr1', 'user@rr1'),
    media.replace('videoplayback', 'redirect'), media.replace('sabr=1', 'sabr=0'), 'https://youtu.be/' + id]) {
    assert.equal(YT.validMedia(bad), false);
    assert.equal(YT.select({ ...sample(), media: bad }, id), null);
  }
  const isolated = { URL };
  vm.runInNewContext(read('shared/core-isolated.js'), isolated);
  for (const core of [Core, isolated.MimiCore]) {
    const thumb = 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg';
    assert.ok(core.isAllowedMediaUrl(thumb, 'youtube'));
    for (const bad of [thumb + '?next=evil', thumb.replace('hqdefault', 'x'), url, media]) {
      assert.equal(core.isAllowedMediaUrl(bad, 'youtube'), false);
    }
  }
});

test('video options prefer AVC, match actual pixels, take default AAC audio and never expose playback URLs', () => {
  const info = sample();
  info.formats.unshift(track(399, 1080, 'av01.0.08M.08'), { ...track(141), defaultTrack: true });
  const selected = YT.select(info, id);
  assert.deepEqual(selected.item.videos.map(v => v.label), ['1080p', '720p', '360p']);
  assert.equal(selected.item.videos[0].itag, 137);
  assert.equal(selected.audio.itag, 141);
  assert.equal(JSON.stringify(selected.item).includes('googlevideo'), false);
  assert.equal(JSON.stringify(selected.item).includes(info.config), false);
  const vertical = { ...track(399, 1080, 'av01.0.08M.08'), width: 1080, height: 1920 };
  assert.equal(YT.select({ ...info, formats: [vertical, track(140)] }, id).item.videos[0].label, '1080p · AV1');
});

test('no silent, oversized, invalid or unrelated files are offered', () => {
  for (const formats of [[track(140)], [track(137, 1080)], [track(140), { ...track(136, 720), contentLength: String(YT.maxBytes) }],
    [track(140), { ...track(136, 720), width: -30 }], [track(140), track(136, 720, 'invalid')]]) {
    assert.equal(YT.select({ ...sample(), formats }, id), null);
  }
  assert.equal(YT.select(sample(), 'abcdefghijk'), null);
});

function player(overrides = {}, entries = [media]) {
  const response = { playabilityStatus: { status: 'OK' }, videoDetails: { videoId: id, lengthSeconds: '12' },
    playerConfig: { mediaCommonConfig: { mediaUstreamerRequestConfig: { videoPlaybackUstreamerConfig: 'AQID' } } },
    streamingData: { serverAbrStreamingUrl: media, adaptiveFormats: sample().formats }, ...overrides };
  const node = { classList: { contains: () => false }, querySelector: () => ({}), getPlayerResponse: () => response };
  const context = { URL, window: {}, location: new URL(url), document: { querySelector: () => node },
    performance: { getEntriesByType: () => entries.map(name => ({ name })) } };
  vm.runInNewContext(read('shared/youtube.js'), context);
  return context.MimiYouTube.readPlayer(id);
}

test('player data must match the active video, never an ad, prior route, live stream or protected source', () => {
  const other = media.replace('file1', 'file2');
  assert.equal(player({}, [media, other]).media, media);
  assert.ok(player({}, [other]).error);
  assert.ok(player({ videoDetails: { videoId: 'abcdefghijk' } }).error);
  assert.ok(player({ videoDetails: { videoId: id, isLive: true } }).error);
  assert.ok(player({ playabilityStatus: { status: 'LOGIN_REQUIRED' } }).error);
  assert.ok(player({ streamingData: { licenseInfos: [{}] } }).error);
  assert.ok(YT.select(player(), id));
});

test('the latest matching playback survives long pages, unrelated resources and malformed entries', () => {
  const extra = Array(750).fill('https://i.ytimg.com/image.jpg');
  const latest = media + '&rn=5';
  assert.equal(player({}, [media, latest, ...extra, media.replace('file1', 'other'), 'bad.googlevideo.com/videoplayback?']).media, latest);
  assert.ok(player({}, [media.replace('file1', 'other'), ...extra]).error);
  assert.equal(player({}, [media, media.replace('https:', 'http:')]).media, media);
});

function worker(opts = {}) {
  let listen, onChanged;
  const requests = [], downloads = [], blobMessages = [], searches = [];
  const storage = opts.session && {
    local: { async get() { return {}; } },
    session: { async get() { return structuredClone(opts.session); }, async set(value) { Object.assign(opts.session, value); } }
  };
  const sender = { id: 'mimi', url: 'https://www.youtube.com/@example/shorts',
    tab: { id: 3, url }, frameId: 0, documentId: 'doc1' };
  const context = {
    URL, Blob, setTimeout: opts.setTimeout || setTimeout, clearTimeout, importScripts() {}, self: { MimiCore: Core, MimiYouTube: YT },
    chrome: {
      storage,
      runtime: {
        id: 'mimi', getURL: resource => 'chrome-extension://mimi/' + resource,
        onMessage: { addListener(fn) { listen = fn; } },
        getContexts: async () => [{}],
        async sendMessage(message) {
          blobMessages.push(message.type);
          return { url: 'blob:chrome-extension://mimi/unique' };
        }
      },
      downloads: {
        async download(args) { downloads.push(args); return 15; },
        async search({ id }) { searches.push(id); return [{ state: opts.state || 'complete' }]; },
        onChanged: {
          addListener(fn) { onChanged = fn; },
          removeListener(fn) { if (fn === onChanged) onChanged = null; }
        }
      },
      tabs: { get: async () => ({ url: opts.navigated && requests.length ? 'https://www.youtube.com/' : url }) },
      scripting: { async executeScript(args) {
        requests.push(args);
        return [{ result: opts.info || sample(), documentId: opts.document || 'doc1' }];
      } }
    }
  };
  vm.runInNewContext(read('background.js'), context);
  const send = (message, user = sender) => new Promise(resolve => listen(message, user, resolve));
  return { requests, downloads, blobMessages, searches, sender, send, onChanged: () => onChanged };
}

test('the current tab and exact document are checked before and after same-page navigation', async () => {
  const { send, requests, sender } = worker();
  const message = { type: 'youtube_info', id };
  for (const invalid of [{ ...sender, frameId: 9 }, { ...sender, url: 'https://evil.test' },
    { ...sender, id: 'not-mimi' }, { ...sender, url: 'https://m.youtube.com/' }]) {
    assert.equal((await send(message, invalid)).ok, false);
  }
  assert.equal(requests.length, 0);
  assert.equal((await send(message)).item.id, id);
  assert.deepEqual(Array.from(requests[0].target.documentIds), ['doc1']);
  for (const options of [{ navigated: true }, { document: 'doc2' }, { info: { ...sample(), id: 'abcdefghijk' } }]) {
    assert.equal((await worker(options).send(message)).ok, false);
  }
});

test('media libraries load on demand for listed qualities only and run in the isolated document', async () => {
  const { send, requests } = worker();
  assert.equal((await send({ type: 'youtube_prepare', id, itag: 666 })).ok, false);
  assert.equal(requests.length, 1);
  const res = await send({ type: 'youtube_prepare', id, itag: 136, url: 'https://evil.test' });
  assert.equal(res.job.media, media);
  assert.equal(res.job.video.height, 720);
  assert.equal(res.job.audio.itag, 140);
  assert.equal(res.job.filename, 'YouTube_Test _ video_720p.mp4');
  assert.equal(requests.at(-1).world, 'ISOLATED');
  assert.deepEqual(Array.from(requests.at(-1).files), ['shared/yt-media.js', 'content/youtube-save.js']);
  const manifest = JSON.parse(read('manifest.json'));
  assert.equal(manifest.content_scripts.some(s => s.world === 'MAIN' && s.matches.some(m => m.includes('youtube'))), false);
  assert.equal(manifest.content_scripts.some(s => s.js.includes('shared/yt-media.js')), false);
  assert.equal(manifest.permissions.some(p => ['cookies', 'webRequest', 'nativeMessaging'].includes(p)), false);
});

test('the extension accepts only local MP4 data and releases Blob URLs on success or interruption', async () => {
  const file = new Blob(['0000ftyp', new Uint8Array(128)], { type: 'video/mp4' });
  for (const state of ['complete', 'interrupted']) {
    const w = worker({ state });
    const msg = { type: 'youtube_file', file, filename: '../video.bad.mp4' };
    assert.equal((await w.send({ ...msg, file: new Blob(['garbage'.repeat(20)], { type: 'video/mp4' }) })).ok, false);
    assert.equal((await w.send(msg, { ...w.sender, frameId: 1 })).ok, false);
    assert.equal(w.downloads.length, 0);
    assert.equal((await w.send(msg)).state, state);
    assert.equal(w.downloads.length, 1);
    assert.equal(w.downloads[0].filename.includes('/'), false);
    assert.ok(w.downloads[0].filename.endsWith('.mp4'));
    assert.deepEqual(w.blobMessages, ['create', 'release']);
    assert.equal(w.onChanged(), null);
  }
});

test('a delayed MP4 save releases its Blob even after the visible progress deadline', async () => {
  for (const state of ['complete', 'interrupted']) {
    let deadline;
    const w = worker({ state: 'in_progress', setTimeout(fn, ms) { if (ms === 20000) deadline = fn; } });
    const file = new Blob(['0000ftyp', new Uint8Array(128)], { type: 'video/mp4' });
    const result = w.send({ type: 'youtube_file', file, filename: 'long.mp4' });
    await new Promise(resolve => setImmediate(resolve));
    deadline();
    assert.equal((await result).state, 'pending');
    assert.deepEqual(w.blobMessages, ['create']);
    const listener = w.onChanged();
    assert.equal(typeof listener, 'function');
    listener({ id: 23, state: { current: state } });
    listener({ id: 15, state: { current: 'in_progress' } });
    assert.deepEqual(w.blobMessages, ['create']);
    listener({ id: 15, state: { current: state } });
    listener({ id: 15, state: { current: state } });
    assert.deepEqual(w.blobMessages, ['create', 'release']);
    assert.equal(w.onChanged(), null);
  }
});

test('a new worker checks only outstanding YouTube IDs and releases the Blob on a late terminal event', async () => {
  const session = {};
  let deadline;
  const original = worker({ session, state: 'in_progress', setTimeout(fn, ms) { if (ms === 20000) deadline = fn; } });
  const file = new Blob(['0000ftyp', new Uint8Array(128)], { type: 'video/mp4' });
  const result = original.send({ type: 'youtube_file', file, filename: 'delayed.mp4' });
  await new Promise(resolve => setImmediate(resolve));
  deadline();
  assert.equal((await result).state, 'pending');
  assert.equal(session.mimi_yt_pending.length, 1);
  const restarted = worker({ session, state: 'in_progress' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(restarted.searches, [15]);
  restarted.onChanged()({ id: 23, state: { current: 'complete' } });
  assert.equal(restarted.blobMessages.length, 0);
  restarted.onChanged()({ id: 15, state: { current: 'interrupted' } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(restarted.blobMessages, ['release']);
  assert.equal(session.mimi_yt_pending.length, 0);
});

test('generic download and link batches cannot be used for YouTube video URLs', async () => {
  const w = worker();
  assert.equal((await w.send({ type: 'download', site: 'youtube', url: media })).ok, false);
  const popup = { id: 'mimi', url: 'chrome-extension://mimi/popup/popup.html' };
  assert.equal((await w.send({ type: 'batch', urls: [url] }, popup)).ok, false);
  assert.equal((await w.send({ type: 'download_many', items: [{ site: 'youtube', url: media }] }, popup)).ok, false);
  assert.equal(w.downloads.length, 0);
});
