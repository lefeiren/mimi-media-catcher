(function (root, factory) {
  const api = Object.freeze(factory());
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MimiCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : self, function () {
  'use strict';

  const VERSION = '0.6.1';
  const MAX_IMAGES = 200;
  const PAGE_HOSTS = {
    douyin: ['douyin.com'],
    x: ['x.com', 'twitter.com'],
    tiktok: ['tiktok.com'],
    xhs: ['xiaohongshu.com'],
    youtube: ['youtube.com', 'youtu.be']
  };
  const MEDIA_HOSTS = {
    douyin: [
      'douyinvod.com', 'douyinpic.com', 'douyincdn.com', 'douyinstatic.com',
      'byteimg.com', 'bytecdn.cn', 'bytedance.com', 'snssdk.com',
      'iesdouyin.com', 'amemv.com'
    ],
    x: ['video.twimg.com', 'pbs.twimg.com'],
    tiktok: [
      'tiktokcdn.com', 'tiktokcdn-us.com', 'tiktokcdn-eu.com', 'tiktokcdn-in.com',
      'tiktokv.com', 'muscdn.com', 'byteoversea.com', 'bytefcdn-oversea.com',
      'ibyteimg.com', 'ibytedtos.com'
    ],
    xhs: ['xhscdn.com', 'xhscdn.net'],
    youtube: ['i.ytimg.com']
  };

  function hostMatches(host, suffix) {
    host = String(host || '').toLowerCase().replace(/\.$/, '');
    suffix = String(suffix || '').toLowerCase();
    return host === suffix || host.endsWith('.' + suffix);
  }

  function siteFromHost(host) {
    for (const [site, hosts] of Object.entries(PAGE_HOSTS)) {
      if (hosts.some(suffix => hostMatches(host, suffix))) return site;
    }
    return null;
  }

  function siteFromUrl(raw) {
    try { return siteFromHost(new URL(raw).hostname); }
    catch (_) { return null; }
  }

  function isSecureUrl(url) {
    return url.protocol === 'https:' && !url.username && !url.password && !url.port;
  }

  function isDouyinProfileUrl(raw) {
    try {
      const url = new URL(raw);
      return isSecureUrl(url) && siteFromHost(url.hostname) === 'douyin' &&
        !url.searchParams.get('modal_id') &&
        /^\/user\/[^/?#]+\/?$/.test(url.pathname);
    } catch (_) { return false; }
  }

  function isTikTokProfileUrl(raw) {
    try {
      const url = new URL(raw);
      return isSecureUrl(url) && siteFromHost(url.hostname) === 'tiktok' && /^\/@[^/?#]+\/?$/.test(url.pathname);
    } catch (_) { return false; }
  }

  function isXhsProfileUrl(raw) {
    try {
      const url = new URL(raw);
      return isSecureUrl(url) && siteFromHost(url.hostname) === 'xhs' && /^\/user\/profile\/[^/?#]+\/?$/.test(url.pathname);
    } catch (_) { return false; }
  }

  function isAllowedMediaUrl(raw, site) {
    try {
      const url = new URL(raw);
      if (!isSecureUrl(url)) return false;
      // YouTube video transfers use the dedicated in-tab saver. Only thumbnails
      // can reach the generic chrome.downloads path.
      if (site === 'youtube') return url.hostname === 'i.ytimg.com' && /^\/vi\/[\w-]{11}\/hqdefault\.jpg$/.test(url.pathname) && !url.search && !url.hash;
      if (site === 'tiktok' && hostMatches(url.hostname, 'tiktok.com')) {
        const firstLabel = url.hostname.toLowerCase().split('.')[0];
        if (/^v\d+(?:-|$)/.test(firstLabel)) return true;
        return url.hostname.toLowerCase() === 'www.tiktok.com' && /^\/aweme\/v1\/play\/?$/.test(url.pathname);
      }
      return (MEDIA_HOSTS[site] || []).some(suffix => hostMatches(url.hostname, suffix));
    } catch (_) { return false; }
  }

  function sanitizeFilename(name) {
    return (name || 'video')
      .replace(/[\\/:*?"<>|#\u0000-\u001f]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 80) || 'video';
  }

  function mediaExtension(raw, kind) {
    const fallback = kind === 'audio' ? '.mp3' : kind === 'image' ? '.jpg' : '.mp4';
    const allowed = kind === 'audio' ? /\.(mp3|m4a)$/i : kind === 'image' ? /\.(jpg|jpeg|png|webp|avif)$/i : /\.mp4$/i;
    try {
      const pathname = new URL(String(raw || '')).pathname;
      const match = pathname.match(allowed);
      if (match) return match[0].toLowerCase();
      if (kind === 'image') {
        const format = pathname.match(/(?:^|[!_])(jpg|jpeg|png|webp|avif)(?:[!_]|$)/i);
        if (format) return '.' + format[1].toLowerCase();
      }
      return fallback;
    } catch (_) { return fallback; }
  }

  function cleanMediaUrl(raw) {
    if (!raw) return '';
    return String(raw).replace('/playwm/', '/play/');
  }

  function resolutionFromUrl(raw) {
    const m = String(raw || '').match(/(?:^|\/)(\d{2,5})x(\d{2,5})(?:\/|$)/);
    return m ? { width: Number(m[1]), height: Number(m[2]) } : { width: 0, height: 0 };
  }

  function pickThreeQualities(input, site) {
    const byKey = new Map();
    for (const raw of Array.isArray(input) ? input : []) {
      if (!raw || !/^https:\/\//i.test(String(raw.url || ''))) continue;
      if (site && !isAllowedMediaUrl(raw.url, site)) continue;
      const parsed = resolutionFromUrl(raw.url);
      const q = {
        url: cleanMediaUrl(raw.url),
        width: Number(raw.width) || parsed.width || 0,
        height: Number(raw.height) || parsed.height || 0,
        bitrate: Number(raw.bitrate || raw.bitRate) || 0,
        codec: String(raw.codec || ''),
        label: String(raw.label || '')
      };
      const key = q.width && q.height
        ? q.width + 'x' + q.height
        : q.bitrate ? 'b:' + Math.round(q.bitrate / 1000) : 'u:' + q.url;
      const old = byKey.get(key);
      // 同规格先比较兼容性，再比较码率。完全相同时取最新一份签名地址。
      const avc = /h\.?264|avc/i;
      const compatible = Number(avc.test(q.codec)) - Number(avc.test(old?.codec || ''));
      if (!old || compatible > 0 || (compatible === 0 && q.bitrate >= old.bitrate)) byKey.set(key, q);
    }
    const sorted = [...byKey.values()].sort((a, b) => {
      const ap = a.width * a.height;
      const bp = b.width * b.height;
      return bp - ap || b.bitrate - a.bitrate;
    });
    let chosen = sorted;
    if (sorted.length > 3) chosen = [sorted[0], sorted[Math.floor((sorted.length - 1) / 2)], sorted[sorted.length - 1]];
    const tiers = chosen.length === 1 ? ['原画'] : chosen.length === 2 ? ['高清', '流畅'] : ['高清', '标清', '流畅'];
    return chosen.map((q, i) => {
      // “p” 表示画面的短边像素：竖屏 1080×1920 也应显示为 1080p，而不是 1920p。
      const edge = q.width && q.height ? Math.min(q.width, q.height) : (q.height || q.width);
      const detail = edge ? edge + 'p' : q.bitrate ? Math.round(q.bitrate / 1000) + 'kbps' : '';
      return Object.assign({}, q, {
        tier: tiers[i],
        label: detail ? detail + ' · ' + tiers[i] : (q.label || tiers[i])
      });
    });
  }

  function extractContentId(raw, site) {
    try {
      const u = new URL(raw);
      if (!isSecureUrl(u) || siteFromHost(u.hostname) !== site) return '';
      if (site === 'douyin') {
        const id = u.pathname.match(/^\/(?:video|note)\/(\d+)\/?$/)?.[1] || '';
        const modal = u.searchParams.getAll('modal_id');
        if (!modal.length) return id;
        if (modal.length !== 1 || !/^\d+$/.test(modal[0]) || (id && id !== modal[0])) return '';
        return modal[0];
      }
      if (site === 'tiktok') return u.pathname.match(/^\/@[^/]+\/(?:video|photo)\/(\d+)\/?$/)?.[1] || '';
      if (site === 'xhs') return u.pathname.match(/^\/(?:explore|discovery\/item)\/([\w-]+)\/?$/)?.[1] || '';
      if (site === 'x') return u.pathname.match(/\/status\/(\d+)(?:\/|$)/)?.[1] || '';
      if (site === 'youtube') {
        if (u.hostname === 'youtu.be') return u.pathname.match(/^\/([\w-]{11})\/?$/)?.[1] || '';
        if (!['www.youtube.com', 'm.youtube.com', 'youtube.com'].includes(u.hostname)) return '';
        const ids = u.searchParams.getAll('v');
        if (u.pathname === '/watch') return ids.length === 1 && /^[\w-]{11}$/.test(ids[0]) ? ids[0] : '';
        return u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})\/?$/)?.[1] || '';
      }
    } catch (_) {}
    return '';
  }

  return {
    VERSION,
    MAX_IMAGES,
    PAGE_HOSTS,
    MEDIA_HOSTS,
    hostMatches,
    siteFromHost,
    siteFromUrl,
    isDouyinProfileUrl,
    isTikTokProfileUrl,
    isXhsProfileUrl,
    isAllowedMediaUrl,
    sanitizeFilename,
    mediaExtension,
    cleanMediaUrl,
    resolutionFromUrl,
    pickThreeQualities,
    extractContentId
  };
});
