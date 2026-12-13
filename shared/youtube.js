/* Standalone helpers shared by the worker and isolated YouTube controls. */
(() => {
  'use strict';
  function videoId(raw) {
    try {
      const url = new URL(raw);
      if (url.protocol !== 'https:' || url.username || url.password || url.port) return '';
      if (url.hostname === 'youtu.be') return url.pathname.match(/^\/([\w-]{11})\/?$/)?.[1] || '';
      if (!['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)) return '';
      if (url.pathname === '/watch') {
        const ids = url.searchParams.getAll('v');
        return ids.length === 1 && /^[\w-]{11}$/.test(ids[0]) ? ids[0] : '';
      }
      return url.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})\/?$/)?.[1] || '';
    } catch (_) { return ''; }
  }

  // Executed once in MAIN. Return only the current player's media metadata.
  function readPlayer(id) {
    const shorts = location.pathname.startsWith('/shorts/');
    const node = document.querySelector(shorts
      ? 'ytd-reel-video-renderer[is-active] #movie_player, #shorts-player, ytd-reel-video-renderer[is-active] .html5-video-player'
      : '#movie_player, .html5-video-player');
    if (node?.classList.contains('ad-showing')) return { error: '请等广告播放结束后再试。' };
    let player;
    try { player = node?.getPlayerResponse?.(); } catch (_) {}
    const response = player?.videoDetails?.videoId ? player : window.ytInitialPlayerResponse;
    if (response?.videoDetails?.videoId !== id) return { error: '当前视频尚未加载，请稍后重新识别。' };
    const details = response.videoDetails;
    const streams = response.streamingData || {};
    if (details.isLive || details.isUpcoming || response.microformat?.playerMicroformatRenderer?.liveBroadcastDetails?.isLiveNow) {
      return { error: '暂不支持正在直播或尚未开始的视频。' };
    }
    if (response.playabilityStatus?.status !== 'OK' || streams.licenseInfos?.length || node?.querySelector('video')?.mediaKeys) {
      return { error: '当前视频不可播放或受保护。' };
    }
    const config = response.playerConfig?.mediaCommonConfig?.mediaUstreamerRequestConfig?.videoPlaybackUstreamerConfig;
    let media = '';
    try {
      const base = new URL(streams.serverAbrStreamingUrl);
      const key = base.searchParams.get('id');
      // Only use the media endpoint actually played by this video. Other tabs,
      // recommendations, past routes and ads must never supply fallback media.
      const entries = performance.getEntriesByType('resource');
      for (let index = entries.length - 1; key && index >= 0; index--) {
        const name = entries[index]?.name;
        if (typeof name !== 'string' || name.length > 16384 ||
            !/^https:\/\/[a-z0-9.-]+\.googlevideo\.com\/videoplayback\?/i.test(name)) continue;
        let url;
        try { url = new URL(name); } catch (_) { continue; }
        if (!url.hash && url.searchParams.get('id') === key && url.searchParams.get('sabr') === '1') {
          media = url.href;
          break;
        }
      }
    } catch (_) {}
    if (!config || !media) return { error: '请先播放几秒再点重新抓取。仍未识别时，请刷新视频页。' };
    const formats = [];
    for (const f of (streams.adaptiveFormats || []).slice(0, 160)) {
      if (!f || f.drmFamilies?.length || f.drmTrackType || f.isDrc || f.isVb) continue;
      formats.push({
        itag: f.itag, width: f.width, height: f.height, fps: f.fps, bitrate: f.bitrate,
        mimeType: f.mimeType, qualityLabel: f.qualityLabel, audioQuality: f.audioQuality,
        lastModified: f.lastModified, approxDurationMs: f.approxDurationMs, contentLength: f.contentLength,
        xtags: f.xtags, audioChannels: f.audioChannels, defaultTrack: !!f.audioTrack?.audioIsDefault
      });
    }
    return { id, title: String(details.title || '').slice(0, 120), duration: Number(details.lengthSeconds), media, config, formats };
  }

  const maxBytes = 2 * 1024 ** 3;
  function validMedia(raw) {
    try {
      const url = new URL(raw);
      return typeof raw === 'string' && raw.length <= 16384 && url.protocol === 'https:' && !url.username && !url.password &&
        !url.port && !url.hash && /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.googlevideo\.com$/.test(url.hostname) &&
        url.pathname === '/videoplayback' && !!url.searchParams.get('id') && url.searchParams.get('sabr') === '1';
    } catch (_) { return false; }
  }

  // MAIN data is untrusted. Keep only the scalar fields used by the local muxer.
  function cleanFormat(f) {
    if (!f || !Number.isSafeInteger(f.itag) || f.itag <= 0 || !/^\d{1,20}$/.test(f.lastModified) ||
        !Number.isSafeInteger(f.bitrate) || f.bitrate <= 0 || !/^\d{1,12}$/.test(f.approxDurationMs) ||
        !(+f.approxDurationMs > 0) || !/^\d{1,12}$/.test(f.contentLength) || !(+f.contentLength > 0) ||
        (f.xtags != null && (typeof f.xtags !== 'string' || f.xtags.length > 2048))) return;
    const audio = /^audio\/mp4;\s*codecs="mp4a\.[\d.]+"$/i.test(f.mimeType);
    if (!audio && (!/^video\/mp4;\s*codecs="(?:avc1|av01)\.[a-z0-9.]+"$/i.test(f.mimeType) ||
        ![f.width, f.height].every(n => Number.isInteger(n) && n > 0 && n <= 16384))) return;
    const format = {
      itag: f.itag, bitrate: f.bitrate, lastModified: String(f.lastModified), xtags: f.xtags || undefined,
      approxDurationMs: String(f.approxDurationMs), contentLength: String(f.contentLength), mimeType: String(f.mimeType)
    };
    if (audio) return { ...format, audioQuality: String(f.audioQuality || 'AUDIO_QUALITY_MEDIUM').slice(0, 50),
      audioChannels: Number(f.audioChannels) || 2, defaultTrack: f.defaultTrack === true };
    return { ...format, width: f.width, height: f.height, fps: Number(f.fps) || 30,
      qualityLabel: String(f.qualityLabel || Math.min(f.width, f.height) + 'p').slice(0, 32) };
  }

  function select(info, id) {
    if (!info || info.id !== id || !/^[\w-]{11}$/.test(id) || !validMedia(info.media) ||
        typeof info.config !== 'string' || !info.config.length || info.config.length > 65536 ||
        !Array.isArray(info.formats) || !Number.isFinite(info.duration) || info.duration <= 0) return null;
    const formats = info.formats.slice(0, 160).map(cleanFormat)
      .filter(f => f && Math.abs(+f.approxDurationMs / 1000 - info.duration) <= 3);
    const audio = formats.filter(f => f.audioQuality).sort((a, b) =>
      Number(b.defaultTrack) - Number(a.defaultTrack) || (b.itag === 140) - (a.itag === 140) || b.bitrate - a.bitrate)[0];
    if (!audio) return null;
    const edge = v => Math.min(v.width, v.height);
    const avc = v => v.mimeType.includes('avc1');
    const sorted = formats.filter(f => f.width && +f.contentLength + +audio.contentLength <= maxBytes)
      .sort((a, b) => edge(b) - edge(a) || avc(b) - avc(a) || b.bitrate - a.bitrate);
    // Prefer the three common MP4 sizes. Let lower-resolution uploads use
    // their actual remaining sizes and never manufacture a quality tier.
    const unique = sorted.filter((f, i) => sorted.findIndex(v => edge(v) === edge(f)) === i);
    const picked = [];
    for (const target of [1080, 720, 360, Infinity, Infinity, Infinity]) {
      const candidate = unique.find(v => edge(v) <= target && !picked.includes(v));
      if (candidate && picked.length < 3) picked.push(candidate);
    }
    if (!picked.length) return null;
    const videos = picked.sort((a, b) => edge(b) - edge(a)).map(v => ({
      itag: v.itag, width: v.width, height: v.height, label: edge(v) + 'p' + (avc(v) ? '' : ' · AV1')
    }));
    const item = { id, title: String(info.title || id).replace(/\s+/g, ' ').slice(0, 120), videos,
      thumb: 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg' };
    return { item, tracks: picked, audio };
  }

  globalThis.MimiYouTube = Object.freeze({ videoId, readPlayer, select, validMedia, maxBytes });
})();
