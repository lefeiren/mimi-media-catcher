'use strict';
// Synthetic media fixtures for the bundled transport and muxer. No network or real downloads.
const test = require('node:test');
const { execFileSync, spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const root = join(__dirname, '..');
let response, saved, requests;
globalThis.fetch = async () => {
  if (++requests !== 1) throw Error('Unexpected retry against a single-response fixture');
  return new Response(response, { headers: { 'content-type': 'application/vnd.yt-ump' } });
};
globalThis.chrome = { runtime: { async sendMessage({ type, file }) {
  assert.equal(type, 'youtube_file');
  saved = file;
  return { ok: true, state: 'complete' };
} } };
for (const file of ['shared/yt-media.js', 'shared/youtube.js', 'content/youtube-save.js']) require(join(root, file));

function encode(source, args) {
  return execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', source, ...args,
    '-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1']);
}
const encoders = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout;
const available = encoders?.includes('libx264') && encoders.includes(' aac ') && spawnSync('ffprobe', ['-version']).status === 0;
const videoSource = 'testsrc2=size=160x120:duration=8:rate=10';
const video = available && encode(videoSource, ['-g', '10', '-sc_threshold', '0', '-bf', '0', '-c:v', 'libx264']);
const audio = available && encode('sine=duration=8:frequency=400', ['-c:a', 'aac']);
const id = 'offlineTest';
const job = {
  id, config: 'AQID', media: 'https://offline.googlevideo.com/videoplayback?id=local&sabr=1',
  video: { itag: 134, width: 160, height: 120, qualityLabel: '120p', fps: 10, bitrate: 110000,
    mimeType: 'video/mp4; codecs="avc1.4d401f"', lastModified: '123', contentLength: String(video?.length), approxDurationMs: '8000' },
  audio: { itag: 140, audioChannels: 1, audioQuality: 'AUDIO_QUALITY_MEDIUM', bitrate: 75000,
    mimeType: 'audio/mp4; codecs="mp4a.40.2"', lastModified: '123', contentLength: String(audio?.length), approxDurationMs: '8000' }
};

// Minimal fixture encoder for small UMP parts and unsigned protobuf fields.
function uint(n) {
  const bytes = [];
  while (n > 127) { bytes.push(128 | (n & 127)); n >>>= 7; }
  return Buffer.from([...bytes, n]);
}
function fields(values) {
  return Buffer.concat(Object.entries(values).flatMap(([key, value]) => {
    if (typeof value === 'number') return [uint(key * 8), uint(value)];
    const data = Buffer.from(value);
    return [uint(key * 8 + 2), uint(data.length), data];
  }));
}
function fixture(damage, videoData) {
  const parts = [];
  function add(type, bytes) {
    const n = bytes.length;
    assert(n < 2097152);
    const size = n < 128 ? [n] : n < 16384 ? [128 | (n & 63), n >>> 6] : [192 | (n & 31), n >>> 5, n >>> 13];
    parts.push(Buffer.from([type, ...size]), bytes);
  }
  for (const [buf, fmt] of [[videoData, job.video], [audio, job.audio]]) {
    const starts = [0];
    for (let i = 0; i < buf.length;) {
      const length = buf.readUInt32BE(i);
      assert(length >= 8 && i + length <= buf.length);
      if (buf.toString('ascii', i + 4, i + 8) === 'moof') starts.push(i);
      i += length;
    }
    const last = starts.length - 1;
    const shorten = damage === 'renumbered' && buf === videoData;
    const step = Math.floor(8000 / last);
    const formatId = fields({ 1: fmt.itag, 2: 123 });
    add(42, fields({ 1: id, 2: formatId, 4: shorten ? last - 3 : last, 5: fmt.mimeType, 9: 8000, 10: 1000 }));
    for (let n = 0; n <= last; n++) {
      const middle = buf === videoData && n >= 3 && n <= 5;
      if (shorten && middle) continue;
      const num = shorten && n > 5 ? n - 3 : n;
      const chunk = buf.subarray(starts[n], starts[n + 1]);
      const ref = Buffer.from([n + 1]);
      // Preserve the declared length even when truncating a fragment.
      add(20, fields({ 1: n + 1, 2: id, 3: fmt.itag, 8: Number(!n), 9: num,
        11: n ? (n - 1) * step : 0, 12: n ? step : 0, 13: formatId, 14: chunk.length }));
      const truncate = damage === 'video' ? middle : damage === 'audio' && buf === audio && n === 1;
      add(21, Buffer.concat([ref, truncate ? chunk.subarray(0, -1) : chunk]));
      add(22, ref);
    }
  }
  return Buffer.concat(parts);
}

const options = { skip: available ? false : 'ffmpeg with libx264, AAC and ffprobe required' };

function run(damage, signal = new AbortController().signal, videoData = video) {
  requests = 0;
  saved = null;
  response = fixture(damage, videoData);
  return MimiSaveYouTube({ ...job, video: { ...job.video, contentLength: String(videoData.length) } }, signal, () => {});
}

test('a complete SABR pair produces an MP4 with all 80 video frames and AAC audio', options, async () => {
  const status = await run();
  assert.equal(requests, 1);
  assert.match(status, /已保存/);
  // The MP4 has a trailing index. Give the decoders a seekable, throwaway file.
  const dir = fs.mkdtempSync(join(tmpdir(), 'mimi-yt-check-'));
  const path = join(dir, 'output.mp4');
  try {
    fs.writeFileSync(path, Buffer.from(await saved.arrayBuffer()));
    const metadata = execFileSync('ffprobe', ['-v', 'quiet', '-show_entries',
      'stream=codec_type,duration,nb_frames,codec_name', '-of', 'json', '-i', path]);
    const { streams } = JSON.parse(metadata);
    const track = streams.find(t => t.codec_type === 'video');
    assert.equal(Number(track.duration), 8);
    assert.equal(Number(track.nb_frames), 80);
    assert.equal(streams.find(t => t.codec_type === 'audio').codec_name, 'aac');
    execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-nostdin', '-i', path, '-f', 'null', '-']);
  } finally {
    fs.rmSync(path, { force: true });
    fs.rmdirSync(dir);
  }
});

test('missing middle fragments cannot pass validation just because the final timestamp matches', options, async () => {
  await assert.rejects(run('video'), /不完整|中断/);
  assert.equal(saved, null);
});

test('a time gap is detected even with contiguous renumbered headers and consistent byte counts', options, async () => {
  await assert.rejects(run('renumbered'), /不完整/);
  assert.equal(saved, null);
});

test('a valid 80-segment track survives the transport history rollover', options, async () => {
  const many = encode(videoSource, ['-g', '1', '-c:v', 'libx264']);
  assert.match(await run(null, undefined, many), /已保存/);
});

test('a valid track with reordered frames survives the packet coverage check', options, async () => {
  const reordered = encode(videoSource, ['-g', '10', '-bf', '2', '-c:v', 'libx264']);
  assert.match(await run(null, undefined, reordered), /已保存/);
});

test('a truncated audio stream never reaches Chrome', options, async () => {
  await assert.rejects(run('audio'), /不完整|中断/);
  assert.equal(saved, null);
});

test('aborting preparation sends no media request or file', options, async () => {
  await assert.rejects(run(null, AbortSignal.abort()));
  assert.equal(requests, 0);
  assert.equal(saved, null);
});
