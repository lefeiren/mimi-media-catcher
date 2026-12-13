/* Loaded in the isolated world only after a download request. */
(() => {
  'use strict';
  const { SabrStream, buildSabrFormat, Input, BlobSource, MP4, EncodedPacketSink, Output,
    Mp4OutputFormat, StreamTarget, EncodedVideoPacketSource, EncodedAudioPacketSource } = globalThis.MimiMediaTools;
  const YT = globalThis.MimiYouTube;

  // Batch small fragments into browser-managed Blobs, keeping JS heap usage bounded.
  async function receive(stream, count) {
    const parts = [];
    let pending = [], size = 0;
    const reader = stream.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        count(value.byteLength);
        pending.push(value);
        size += value.byteLength;
        if (size >= 4 * 1024 ** 2) {
          parts.push(new Blob(pending));
          pending = [];
          size = 0;
        }
      }
      return new Blob([...parts, ...pending]);
    } finally { reader.releaseLock(); }
  }

  // The bundled reader drops short segments but can still reach the final
  // segment. Its per-track history rolls over after 64 segments. Account for
  // each completed segment once as it arrives, without retaining media in JS.
  function trackIntegrity() {
    let last = -1, expected = 0, bytes = 0, lengthsKnown = true, gap = false;
    return {
      update(track) {
        if (!track?.trackedSegments) return;
        expected = Number(track.endSegmentNum) || expected;
        for (const segment of track.trackedSegments.values()) {
          const n = Number(segment.segmentNumber);
          if (n <= last) continue;
          // Some sources include a separate initialization segment numbered 0.
          if (!Number.isSafeInteger(n) || n > Math.max(1, last + 1)) gap = true;
          last = n;
          const size = Number(segment.mediaHeader?.segmentLengthBytes);
          if (Number.isSafeInteger(size) && size > 0) bytes += size;
          else lengthsKnown = false;
        }
      },
      complete(blob) {
        return !gap && last >= 0 && (!expected || last === expected) &&
          (!lengthsKnown || bytes === blob.size);
      }
    };
  }

  async function fetchTracks(job, signal, report) {
    const video = buildSabrFormat(job.video);
    const audio = buildSabrFormat(job.audio);
    const total = video.contentLength + audio.contentLength;
    let received = 0, problem = '', stallTimer;
    const stream = new SabrStream({
      videoId: job.id, videoPlaybackUstreamerConfig: job.config, serverAbrStreamingUrl: job.media,
      formats: [video, audio], clientInfo: { clientName: 1, clientVersion: new URL(job.media).searchParams.get('cver') || '' },
      fetchFunction: async (url, init) => {
        signal.throwIfAborted();
        if (!YT.validMedia(url.href)) throw new Error('无效的媒体源');
        const response = await fetch(url, { ...init, credentials: 'omit', redirect: 'error' });
        if (!response.ok) problem = '视频源暂不可用，请刷新播放页后再试。';
        return response;
      }
    });
    const abort = () => stream.abort();
    const count = n => {
      signal.throwIfAborted();
      received += n;
      if (received > YT.maxBytes || received > total * 1.2 + 1024 ** 2) {
        problem = '文件超出预计大小，请选择较低的画质。';
        throw new Error(problem);
      }
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => { problem = '媒体传输超时，请重新播放后再试。'; abort(); }, 45000);
      report('下载中 ' + Math.min(99, Math.floor(received * 100 / total)) + '%');
    };
    signal.addEventListener('abort', abort, { once: true });
    const videoCheck = trackIntegrity(), audioCheck = trackIntegrity();
    stream.on('trackStateUpdate', tracks => {
      videoCheck.update(tracks.video);
      audioCheck.update(tracks.audio);
    });
    stream.on('streamProtectionStatusUpdate', state => {
      if (state.status === 3) {
        problem = '此视频源限制了下载，无法保存。';
        abort();
      }
    });
    try {
      signal.throwIfAborted();
      count(0);
      const { videoStream, audioStream } = stream.start({
        videoFormat: video, audioFormat: audio, isPostLiveDvr: false, maxRetries: 1
      });
      const tracks = await Promise.all([receive(videoStream, count), receive(audioStream, count)]);
      if (!tracks[0].size || !tracks[1].size) throw new Error('缺少音视频轨道');
      if (!videoCheck.complete(tracks[0]) || !audioCheck.complete(tracks[1])) {
        problem = '音视频分片不完整，已停止保存，请重新下载。';
        throw new Error(problem);
      }
      return tracks;
    } catch (_) {
      if (!stream.isAborted) abort();
      throw new Error(problem || '下载中断，请重新播放视频后再试。');
    } finally {
      clearTimeout(stallTimer);
      signal.removeEventListener('abort', abort);
    }
  }

  // Regular MP4, no re-encoding. StreamTarget patches the mdat length at the end.
  async function mux(blobs, job, signal, report) {
    const inputs = blobs.map(blob => new Input({ formats: [MP4], source: new BlobSource(blob) }));
    let file = new Blob([], { type: 'video/mp4' });
    const target = new StreamTarget(new WritableStream({
      write({ position, data }) {
        signal.throwIfAborted();
        if (position > file.size) throw new Error('文件写入失败');
        file = new Blob([file.slice(0, position), data, file.slice(position + data.byteLength)], { type: 'video/mp4' });
      }
    }), { chunked: true, chunkSize: 4 * 1024 ** 2 });
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target });
    try {
      const video = await inputs[0].getPrimaryVideoTrack();
      const audio = await inputs[1].getPrimaryAudioTrack();
      if (!video || !audio || await video.getDisplayWidth() !== job.video.width ||
          await video.getDisplayHeight() !== job.video.height) throw new Error('轨道不匹配');
      const picture = new EncodedVideoPacketSource(await video.getCodec());
      const sound = new EncodedAudioPacketSource(await audio.getCodec());
      output.addVideoTrack(picture);
      output.addAudioTrack(sound);
      await output.start();
      async function copy(track, dest, expectedMs) {
        let first = true, start = Infinity, end = 0, coverage = 0;
        const config = await track.getDecoderConfig();
        for await (const packet of new EncodedPacketSink(track).packets()) {
          signal.throwIfAborted();
          await dest.add(packet, first ? { decoderConfig: config } : undefined);
          first = false;
          start = Math.min(start, packet.timestamp);
          end = Math.max(end, packet.timestamp + packet.duration);
          coverage += packet.duration;
          if (track === video) report('合并中 ' + Math.min(99, Math.floor(end * 100000 / expectedMs)) + '%');
        }
        dest.close();
        // Compare the sum of actual durations to the span, independent of
        // frame rate and B-frame presentation order. Allow encoder priming.
        if (first || !Number.isFinite(coverage) || start > 1 ||
            Math.abs(end - expectedMs / 1000) > 1 || end - start - coverage > 0.5) {
          throw new Error('视频不完整');
        }
      }
      await Promise.all([copy(video, picture, job.video.approxDurationMs), copy(audio, sound, job.audio.approxDurationMs)]);
      await output.finalize();
      return file;
    } catch (_) {
      await output.cancel().catch(() => {});
      throw new Error('音视频不完整或格式不兼容，请换一个画质。');
    } finally { inputs.forEach(input => input.dispose()); }
  }

  globalThis.MimiSaveYouTube = async (job, signal, report) => {
    const blobs = await fetchTracks(job, signal, report);
    signal.throwIfAborted();
    report('正在合并音视频…');
    const file = await mux(blobs, job, signal, report);
    signal.throwIfAborted();
    report('正在保存到下载文件夹…');
    let result;
    try {
      result = await chrome.runtime.sendMessage({ type: 'youtube_file', file, filename: job.filename });
    } catch (_) {}
    if (result?.ok) {
      if (result.state === 'complete') return 'MP4 已保存 ✓';
      if (result.state === 'interrupted') return 'Chrome 已中断保存，请查看下载记录。';
      return '请在 Chrome 下载记录中查看保存进度。';
    }

    // Older Chromium versions serialize Blobs as empty objects. Offer one
    // explicit save click rather than requesting site-wide automatic downloads.
    const save = document.createElement('button');
    save.type = 'button';
    save.textContent = '点击保存 ' + job.filename;
    Object.assign(save.style, { position: 'fixed', right: '18px', bottom: '100px', zIndex: '2147483647',
      fontSize: '14px', color: '#fff', padding: '14px', background: '#5844d4', borderRadius: '12px' });
    const expire = setTimeout(() => save.remove(), 300000);
    save.addEventListener('click', e => {
      if (!e.isTrusted) return;
      clearTimeout(expire);
      const link = document.createElement('a');
      link.download = job.filename;
      link.href = URL.createObjectURL(file);
      link.click();
      save.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    });
    document.documentElement.appendChild(save);
    return '合并完成，请点击紫色按钮保存。';
  };
})();
