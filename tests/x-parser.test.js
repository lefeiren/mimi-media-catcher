const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const coreSource = fs.readFileSync(path.join(root, 'shared/core.js'), 'utf8');
const injectSource = fs.readFileSync(path.join(root, 'content/inject.js'), 'utf8');

const id = '1999999999999999999';
const video = {
  media_key: 'video1',
  media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/cover.jpg',
  video_info: { variants: [
    { content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/a.m3u8' },
    ...[[1920, 1080, 5000000], [1280, 720, 2200000], [640, 360, 500000]].map(([w, h, bitrate]) => ({
      content_type: 'video/mp4', bitrate, url: `https://video.twimg.com/video/${w}x${h}/clip.mp4`
    }))
  ] }
};

async function capture(json, requestUrl = 'https://x.com/i/api/graphql/current/UserOriginalsTimeline') {
  return captureSequence([json], requestUrl);
}

async function captureSequence(responses, requestUrl = 'https://x.com/i/api/graphql/current/UserOriginalsTimeline', pageUrl = 'https://x.com/example') {
  const messages = [];
  let responseIndex = 0;
  const context = {
    URL,
    location: new URL(pageUrl),
    history: { pushState() {}, replaceState() {} },
    document: { documentElement: {}, readyState: 'complete', addEventListener() {}, querySelectorAll() { return []; } },
    addEventListener() {},
    setTimeout(fn) { fn(); return 1; },
    clearTimeout() {},
    setInterval() { return 1; },
    postMessage(payload) { messages.push(payload); },
    fetch() {
      const json = responses[responseIndex++];
      return Promise.resolve({ headers: { get() { return 'application/json'; } }, clone() { return { json: async () => json }; } });
    }
  };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(coreSource, context);
  vm.runInContext(injectSource, context);
  for (const ignored of responses) {
    await context.fetch(requestUrl);
    await new Promise(resolve => setImmediate(resolve));
  }
  return messages.filter(message => message && message.__mimi_dl_v2__).at(-1);
}

test('recognizes current X media_entities2 responses and three real qualities', async () => {
  const payload = await capture({ data: { result: {
    rest_id: id,
    legacy: { lang: 'en' },
    details: { full_text: 'Current X video' },
    core: { user_results: { result: { core: { name: 'Creator' }, legacy: {} } } },
    media_entities2: [video]
  } } });
  assert.equal(payload.items.length, 1);
  const item = payload.items[0];
  assert.equal(item.tweetId, id);
  assert.equal(item.title, 'Current X video');
  assert.equal(item.author, 'Creator');
  assert.equal(item.thumb, video.media_url_https);
  assert.deepEqual(Array.from(item.videos, option => option.label), ['1080p · 高清', '720p · 标清', '360p · 流畅']);
});

test('keeps recent X timeline videos available after a long session', async () => {
  const tweet = number => ({ rest_id: String(BigInt(id) + BigInt(number)), legacy: { full_text: 'Video ' + number, extended_entities: { media: [video] } } });
  const batches = [];
  for (let start = 0; start < 250; start += 25) batches.push({ entries: Array.from({ length: 25 }, (_, index) => tweet(start + index)) });
  const payload = await captureSequence(batches);
  assert.equal(payload.items.length, 200);
  assert.ok(payload.items.some(item => item.tweetId === tweet(249).rest_id));
  assert.ok(!payload.items.some(item => item.tweetId === tweet(0).rest_id));
});

test('recently revisited X videos survive cache eviction', async () => {
  const tweet = number => ({ rest_id: String(BigInt(id) + BigInt(number)), legacy: { extended_entities: { media: [video] } } });
  const batches = [];
  for (let start = 0; start < 590; start += 25) batches.push({ entries: Array.from({ length: Math.min(25, 590 - start) }, (_, index) => tweet(start + index)) });
  batches.push({ entries: [tweet(0)] });
  batches.push({ entries: Array.from({ length: 25 }, (_, index) => tweet(590 + index)) });
  const payload = await captureSequence(batches);
  assert.ok(payload.items.some(item => item.tweetId === tweet(0).rest_id));
  assert.ok(payload.items.some(item => item.tweetId === tweet(614).rest_id));
});

test('X detail pages do not substitute unrelated recommended videos', async () => {
  const payload = await captureSequence([{ tweet: { rest_id: id, legacy: { extended_entities: { media: [video] } } } }], undefined, 'https://x.com/example/status/1888888888888888888');
  assert.equal(payload.items.length, 0);
});

test('continues to recognize legacy X responses', async () => {
  const payload = await capture({ result: { rest_id: id, legacy: { full_text: 'Old X video', extended_entities: { media: [video] } } } });
  assert.equal(payload.items.length, 1);
  assert.equal(payload.items[0].title, 'Old X video');
  assert.equal(payload.items[0].videos.length, 3);
});

test('recognizes a video in deeply nested X timeline modules', async () => {
  let wrapped = { rest_id: id, legacy: { full_text: 'Deep timeline', extended_entities: { media: [video] } } };
  for (let index = 0; index < 23; index++) wrapped = { child: wrapped };
  const payload = await capture(wrapped);
  assert.equal(payload.items.length, 1);
  assert.equal(payload.items[0].tweetId, id);
});

test('recognizes videos embedded in X website cards without trusting card URLs', async () => {
  const unifiedCard = JSON.stringify({ media_entities: { video1: video } });
  for (const bindings of [
    [{ key: 'unified_card', value: { string_value: unifiedCard } }],
    { unified_card: { string_value: unifiedCard } }
  ]) {
    const payload = await capture({ result: {
      rest_id: id,
      legacy: { full_text: 'Website card' },
      card: { legacy: { binding_values: bindings } }
    } });
    assert.equal(payload.items.length, 1);
    assert.equal(payload.items[0].tweetId, id);
    assert.equal(payload.items[0].videos.length, 3);
    assert.equal(payload.items[0].thumb, video.media_url_https);
  }
  const unsafe = { ...video, video_info: { variants: [{ content_type: 'video/mp4', url: 'https://evil.example/video.mp4' }] } };
  const payload = await capture({ result: { rest_id: id, legacy: {}, card: { legacy: { binding_values: [
    { key: 'unified_card', value: { string_value: JSON.stringify({ media_entities: { video1: unsafe } }) } }
  ] } } } });
  assert.equal(payload.items.length, 0);
});

test('rejects untrusted X response origins and media hosts', async () => {
  const tweet = { rest_id: id, media_entities2: [video] };
  assert.equal((await capture({ tweet }, 'https://evil.example/graphql/TweetDetail')).items.length, 0);
  const unsafeVideo = { ...video, video_info: { variants: [{ content_type: 'video/mp4', url: 'https://evil.example/video.mp4' }] } };
  assert.equal((await capture({ tweet: { ...tweet, media_entities2: [unsafeVideo] } })).items.length, 0);
});
