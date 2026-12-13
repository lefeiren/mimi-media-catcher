/* 咪咪抓视频 - 隔离世界桥接与页面浮动下载菜单 */
(() => {
  'use strict';
  const Core = globalThis.MimiCore;
  if (!Core) return;

  const TAG = '__mimi_dl_v2__';
  const RESCAN = '__mimi_rescan_v2__';
  const site = Core.siteFromHost(location.hostname);
  if (!site) return;
  let cached = { site, siteName: '', pageUrl: location.href, route: '', items: [], ver: Core.VERSION, stats: {} };
  let floatOn = true;
  let controlsReady = false, settingsReady = false;
  let scanTimer = 0;
  const pendingMedia = new Set(), unmatchedImages = new Set();
  let mediaIndex = indexMedia(cached);
  const overlayByMedia = new WeakMap();
  const mediaByOverlay = new WeakMap();
  let tiktokMedia = null;
  let tiktokWrap = null;
  let tiktokCapture = null;

  let youtubeMenu;
  if (site === 'youtube') { startYouTube(); return; }

  function startYouTube() {
    const YT = globalThis.MimiYouTube;
    const currentId = () => YT.videoId(location.href);
    let current = '', wrap, active, notice;
    let status = '';
    function attach() {
      const id = currentId();
      const player = id && document.querySelector(location.pathname.startsWith('/shorts/')
        ? 'ytd-reel-video-renderer[is-active] .html5-video-player, #shorts-player'
        : '#movie_player, .html5-video-player');
      const media = player && player.querySelector('video');
      if (current !== id || !floatOn || !media || player.classList.contains('ad-showing') ||
          !wrap?.isConnected || mediaByOverlay.get(wrap) !== media) {
        wrap?.remove();
        wrap = null;
        current = id;
        if (!media || !floatOn || player?.classList.contains('ad-showing')) return;
        addOverlay(media);
        wrap = overlayByMedia.get(media);
      }
    }
    function report(text) {
      if (text === status) return;
      status = text;
      if (notice) {
        notice.textContent = text;
        if (text.startsWith('正在保存')) notice.nextElementSibling?.remove();
      }
    }
    function showProgress(task) {
      const box = document.createElement('div');
      Object.assign(box.style, {
        position: 'fixed', right: '18px', bottom: '24px', color: '#fff', background: '#1b1924',
        padding: '12px 16px', borderRadius: '12px', zIndex: '2147483647', boxShadow: '0 4px 16px #1115',
        font: '14px/20px -apple-system,BlinkMacSystemFont,sans-serif', maxWidth: '360px'
      });
      notice = document.createElement('span');
      const cancel = menuRow('取消', () => task.abort(), '#ffc4db');
      Object.assign(cancel.style, { display: 'inline-block', width: 'auto', margin: '0 0 0 8px', padding: '2px 6px' });
      box.append(notice, cancel);
      (document.fullscreenElement || document.documentElement).appendChild(box);
      return { box, cancel };
    }
    async function save(item, itag) {
      if (active) return '本页已有下载任务';
      if (!item.id || item.id !== currentId()) return '视频已切换，请重新识别。';
      const task = new AbortController();
      active = task;
      const { box, cancel } = showProgress(task);
      status = '';
      closeMenus();
      report('正在准备下载，请保留此标签页…');
      try {
        const res = await chrome.runtime.sendMessage({
          type: 'youtube_prepare', id: item.id, itag, loaded: !!globalThis.MimiSaveYouTube
        });
        if (!res?.ok) throw new Error(res?.error || '准备失败，请刷新页面。');
        if (item.id !== currentId()) throw new Error('视频已切换，请重新识别。');
        const hint = await globalThis.MimiSaveYouTube(res.job, task.signal, report);
        report(hint || 'MP4 已交给 Chrome 保存 ✓');
      } catch (error) {
        report(task.signal.aborted ? '已取消下载' : String(error.message || '下载失败，请刷新后再试。'));
      } finally {
        cancel.remove();
        notice = null;
        active = null;
        setTimeout(() => box.remove(), 6500);
      }
      return status;
    }
    async function identify() {
      const id = currentId();
      if (!id) throw new Error('请打开 YouTube 视频播放页或 Shorts。');
      const result = await chrome.runtime.sendMessage({ type: 'youtube_info', id });
      if (!result?.ok) throw new Error(result?.error || '请刷新页面后重试。');
      if (result.item.id !== currentId()) throw new Error('视频已切换，请重新识别。');
      return result.item;
    }
    youtubeMenu = async (menu) => {
      menu.textContent = '正在识别当前视频…';
      menu.style.font = '13px/20px -apple-system,BlinkMacSystemFont,sans-serif';
      try {
        const item = await identify();
        if (!menu.isConnected) return;
        const title = document.createElement('div');
        title.style.cssText = 'padding:5px 8px 7px;color:#bbb;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
        title.textContent = item.title;
        menu.replaceChildren(title);
        if (active) menu.appendChild(menuRow('正在下载 · 取消任务', () => active?.abort(), '#ffc4db'));
        else for (const option of item.videos) {
          menu.appendChild(menuRow('🎬 ' + option.label + ' · 含声音  ↓', () => save(item, option.itag)));
        }
        menu.appendChild(menuRow('🖼 下载封面  ↓', async row => {
          if (currentId() !== item.id) return;
          const result = await download(item.thumb, Core.sanitizeFilename(item.title) + '_cover.jpg', 'image');
          row.textContent = result?.ok ? '已开始下载 ✓' : '下载失败';
        }, '#ffd39b'));
      } catch (e) { menu.textContent = e.message; }
    };
    chrome.runtime.onMessage.addListener((message, sender, reply) => {
      if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return;
      if (message.type === 'youtube_save') {
        if (active || !message.id || message.id !== currentId()) {
          reply({ ok: false, error: active ? '已有任务，请查看页面进度' : '视频已切换，请重新识别。' });
        } else {
          save({ id: message.id }, message.itag);
          reply({ ok: true });
        }
        return;
      }
      if (message.type === 'rescan') { attach(); reply({ ok: true }); return; }
      if (message.type !== 'get_items') return;
      const base = { site, siteName: 'YouTube', ver: Core.VERSION, pageUrl: location.href };
      identify().then(item => reply({ ...base, items: [item], activeItemId: item.id }))
        .catch(e => reply({ ...base, items: [], error: e.message }));
      return true;
    });
    chrome.storage.local.get({ mimi_float: true }, result => { floatOn = !!result.mimi_float; attach(); });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.mimi_float) return;
      floatOn = !!changes.mimi_float.newValue;
      attach();
    });
    for (const event of ['yt-navigate-finish', 'yt-page-data-updated', 'playing', 'loadedmetadata']) {
      document.addEventListener(event, attach, true);
    }
    document.addEventListener('pointerover', e => {
      if (e.target.tagName === 'VIDEO' || (!wrap?.isConnected && e.target.closest?.('.html5-video-player'))) attach();
    }, { passive: true });
    document.addEventListener('click', e => {
      if (wrap && !wrap.contains(e.target)) wrap.querySelector('.mimi-dl-v2-menu')?.remove();
    }, true);
  }

  function safeItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const videos = Core.pickThreeQualities(Array.isArray(raw.videos) ? raw.videos.slice(0, 24) : [], site);
    const seenImages = new Set();
    const images = (Array.isArray(raw.images) ? raw.images : []).slice(0, Core.MAX_IMAGES).filter(image => {
      if (!image || !Core.isAllowedMediaUrl(image.url, site) || seenImages.has(image.url)) return false;
      seenImages.add(image.url);
      return true;
    }).map((image, index) => ({
      url: image.url,
      width: Number(image.width) || 0,
      height: Number(image.height) || 0,
      label: String(image.label || ('图片 ' + (index + 1))).slice(0, 40)
    }));
    let pageUrl = '';
    if (['xhs', 'tiktok'].includes(site) && raw.pageUrl) {
      try {
        const page = new URL(raw.pageUrl);
        const match = site === 'tiktok'
          ? page.pathname.match(/^\/@[^/]+\/(?:video|photo)\/(\d+)\/?$/)
          : page.pathname.match(/^\/(?:explore|discovery\/item)\/([\w-]+)\/?$/);
        if (page.protocol === 'https:' && !page.port && !page.username && !page.password && Core.siteFromHost(page.hostname) === site && match && match[1] === String(raw.id || '')) pageUrl = page.href;
      } catch (_) {}
    }
    if (!videos.length && !images.length && !pageUrl) return null;
    return {
      id: String(raw.id || '').slice(0, 100),
      tweetId: String(raw.tweetId || '').slice(0, 40),
      ownerId: String(raw.ownerId || '').slice(0, 120),
      mediaIndex: Number(raw.mediaIndex) || 0,
      title: String(raw.title || '未命名作品').replace(/\s+/g, ' ').slice(0, 120),
      author: String(raw.author || '').replace(/\s+/g, ' ').slice(0, 80),
      thumb: Core.isAllowedMediaUrl(raw.thumb, site) ? raw.thumb : '',
      videos: raw.mediaType === 'image' ? [] : videos,
      images,
      imageCount: Number.isSafeInteger(raw.imageCount) && raw.imageCount > 0 ? raw.imageCount : undefined,
      imagesComplete: raw.imagesComplete === true && raw.imageCount === images.length && images.length > 0,
      mediaType: ['image', 'video'].includes(raw.mediaType) ? raw.mediaType : undefined,
      audios: (Array.isArray(raw.audios) ? raw.audios : []).filter(a => a && Core.isAllowedMediaUrl(a.url, site)).slice(0, 3).map(a => ({ url: a.url, label: String(a.label || '音频').slice(0, 40) })),
      pageUrl,
      source: raw.source === 'detail' ? 'detail' : 'feed'
    };
  }

  function safePayload(raw) {
    if (!raw || raw.site !== site || !Array.isArray(raw.items)) return null;
    try {
      const page = new URL(raw.pageUrl);
      if (page.href !== location.href || page.protocol !== 'https:' || Core.siteFromHost(page.hostname) !== site) return null;
    } catch (_) { return null; }
    return {
      site,
      siteName: String(raw.siteName || '').slice(0, 20),
      pageUrl: location.href,
      route: String(raw.route || '').slice(0, 40),
      items: raw.items.slice(0, 600).map(safeItem).filter(Boolean),
      ver: String(raw.ver || '').slice(0, 20),
      stats: { api: Number(raw.stats?.api) || 0, cached: Number(raw.stats?.cached) || 0,
        videos: Number(raw.stats?.videos) || 0, errors: Number(raw.stats?.errors) || 0 }
    };
  }

  function extractShortVideoId(element) {
    // 小红书用 SPA 弹层打开详情时，<body> 背后仍保留整个推荐列表。
    // 详情媒体必须优先绑定当前路由 ID，否则向上遍历到 body 时会
    // 误拿列表第一条笔记的链接，导致数据已抓到但浮动菜单无法匹配。
    if (site === 'xhs' && element.closest && element.closest('#noteContainer,.note-detail-mask')) {
      const current = location.pathname.match(/\/(?:explore|discovery\/item)\/([\w-]+)/);
      const own = element.closest('[data-note-id]')?.getAttribute('data-note-id');
      if (own && current && own !== current[1]) return own;
      if (current) return current[1];
    }
    let node = element;
    for (let depth = 0; node && depth < 18; depth++, node = node.parentElement) {
      if (!node.getAttribute) continue;
      if (site === 'tiktok') {
        const playerId = String(node.id || '').match(/^xgwrapper-\d+-(\d{8,})$/);
        if (playerId) return playerId[1];
      }
      for (const name of ['data-e2e-vid', 'data-aweme-id', 'data-item-id', 'data-video-id', 'data-note-id']) {
        const value = node.getAttribute(name);
        if (value && (site === 'xhs' ? /^[\w-]{8,100}$/.test(value) : /^\d{8,}$/.test(value))) return value;
      }
      const href = node.getAttribute('href') || '';
      const ownMatch = site === 'xhs'
        ? href.match(/\/(?:explore|discovery\/item)\/([\w-]+)/)
        : href.match(/\/(?:video|photo|note)\/(\d+)/);
      if (ownMatch) return ownMatch[1];
      if (node === document.body || node === document.documentElement) break;
      // 图片只接受自身/祖先的作品标识，避免从大容器里的其他作品链接误配到头像或广告图。
      if (depth > 5 || element.tagName === 'IMG' || !node.querySelectorAll) continue;
      const links = node.querySelectorAll(site === 'xhs'
        ? 'a[href*="/explore/"],a[href*="/discovery/item/"]'
        : 'a[href*="/video/"],a[href*="/photo/"],a[href*="/note/"]');
      const link = links.length === 1 && links[0];
      const match = link && (site === 'xhs'
        ? (link.getAttribute('href') || '').match(/\/(?:explore|discovery\/item)\/([\w-]+)/)
        : (link.getAttribute('href') || '').match(/\/(?:video|photo|note)\/(\d+)/));
      if (match) return match[1];
    }
    if (element.tagName === 'IMG') return '';
    if (site === 'douyin') {
      const modal = new URL(location.href).searchParams.get('modal_id');
      if (modal && /^\d+$/.test(modal)) return modal;
    }
    const detail = site === 'xhs'
      ? location.pathname.match(/\/(?:explore|discovery\/item)\/([\w-]+)/)
      : location.pathname.match(/\/(?:video|photo|note)\/(\d+)/);
    return detail ? detail[1] : '';
  }

  function xContext(video) {
    const article = video.closest('article[data-testid="tweet"]');
    if (!article) return null;
    const links = article.querySelectorAll('a[href*="/status/"]');
    const tweetIds = [];
    for (const link of links) {
      const match = (link.getAttribute('href') || '').match(/\/status\/(\d+)/);
      if (match && !tweetIds.includes(match[1])) tweetIds.push(match[1]);
    }
    const videos = [...article.querySelectorAll('video')];
    return { article, tweetIds, videoIndex: Math.max(0, videos.indexOf(video)) };
  }

  function addressKeys(raw) {
    if (!raw || !/^https?:/i.test(raw)) return [];
    try {
      const path = new URL(raw).pathname.replace(/![^/]*$/, '').replace(/\.[a-z0-9]+$/i, '');
      const parts = path.split('/').filter(Boolean);
      return [path, parts.slice(-2).join('/'), parts.at(-1)].filter((key, i) => key && (!i || key.length > 12));
    } catch (_) { return []; }
  }

  // Normalize once per snapshot, not once for every (DOM image, media) pair.
  // An ambiguous filename/path must never select the first of several posts.
  function indexMedia(snapshot) {
    const ids = new Map(), paths = new Map();
    for (const item of snapshot.items) {
      if (!item.videos.length && !item.images.length) continue;
      if (item.id) ids.set(item.id, item);
      for (const url of [item.thumb, ...item.images.map(i => i.url), ...item.videos.map(v => v.url)]) {
        for (const key of addressKeys(url)) {
          paths.set(key, !paths.has(key) || paths.get(key) === item ? item : null);
        }
      }
    }
    return { ids, paths };
  }

  function byAddress(raw) {
    for (const key of addressKeys(raw)) {
      if (mediaIndex.paths.has(key)) return mediaIndex.paths.get(key);
    }
    return null;
  }

  function sameMediaImage(left, right) {
    const keys = addressKeys(left);
    return addressKeys(right).some(k => keys.includes(k));
  }

  function itemForMedia(media) {
    if (!media || cached.pageUrl !== location.href) return null;
    if (site === 'x') {
      if (media.tagName !== 'VIDEO') return null;
      const context = xContext(media);
      if (!context) return null;
      const { tweetIds, videoIndex } = context;
      const poster = byAddress(media.poster);
      if (poster && (!tweetIds.length || tweetIds.includes(poster.tweetId))) return poster;
      const matches = cached.items.filter(item => tweetIds.includes(item.tweetId) && item.videos.length);
      if (!matches.length || matches.some(item => item.tweetId !== matches[0].tweetId)) return null;
      // A tweet's mediaIndex includes stills, while DOM videoIndex counts videos only.
      return matches.sort((a, b) => a.mediaIndex - b.mediaIndex)[videoIndex] || null;
    }
    const url = media.currentSrc || media.src;
    if (media.tagName === 'IMG') {
      const match = byAddress(url);
      if (!match?.images.length) return null;
      const id = extractShortVideoId(media);
      if (id && match.id !== id) return null;
      return match.images.some(im => sameMediaImage(url, im.url)) ? match : null;
    }
    const id = extractShortVideoId(media);
    if (id) return mediaIndex.ids.get(id) || null;
    return byAddress(url) || byAddress(media.poster);
  }

  function activeMedia() {
    let best = null, score = 0;
    for (const media of document.querySelectorAll(site === 'x' ? 'video' : 'video, img')) {
      const r = media.getBoundingClientRect();
      const w = Math.max(0, Math.min(innerWidth, r.right) - Math.max(0, r.left));
      const h = Math.max(0, Math.min(innerHeight, r.bottom) - Math.max(0, r.top));
      const area = w * h;
      if (!(area > 10000)) continue;
      const playing = media.tagName === 'VIDEO' && !media.paused && !media.ended && media.readyState >= 2;
      const rank = area + (playing ? 1e12 : 0);
      if (rank <= score) continue;
      // A known but not-yet-loaded player must not be replaced with a stale one.
      const item = itemForMedia(media);
      const id = item?.id || (site !== 'x' && media.tagName === 'VIDEO' && extractShortVideoId(media));
      if (!id && !(media.tagName === 'VIDEO' && (site === 'tiktok' || playing))) continue;
      score = rank;
      best = { media, id: id || '' };
    }
    return best;
  }

  function currentSnapshot(active = activeMedia()) {
    if (cached.pageUrl !== location.href) {
      return { site, siteName: cached.siteName, pageUrl: location.href, ver: Core.VERSION, items: [] };
    }
    const media = active?.media;
    const poster = media && (media.poster || media.currentSrc || media.src);
    return { ...cached, activeItemId: active?.id || '', playingPoster: poster && Core.isAllowedMediaUrl(poster, site) ? poster : '' };
  }

  function closeMenus(except) {
    document.querySelectorAll('.mimi-dl-v2-menu').forEach(menu => {
      if (menu !== except) menu.remove();
    });
  }

  function download(url, filename, kind) {
    return chrome.runtime.sendMessage({ type: 'download', site, url, filename, kind: kind || 'video' });
  }

  function menuRow(text, handler, accent) {
    const row = document.createElement('button');
    row.type = 'button';
    row.textContent = text;
    Object.assign(row.style, {
      display: 'block', width: '100%', border: '0', borderRadius: '7px', padding: '9px 10px',
      margin: '2px 0', textAlign: 'left', background: 'transparent', color: accent || '#fff',
      cursor: 'pointer', fontSize: '13px', lineHeight: '18px', fontFamily: '-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif'
    });
    row.addEventListener('mouseenter', () => { row.style.background = 'rgba(255,255,255,.12)'; });
    row.addEventListener('mouseleave', () => { row.style.background = 'transparent'; });
    row.addEventListener('click', event => {
      if (!event.isTrusted) return;
      event.preventDefault();
      event.stopPropagation();
      handler(row);
    });
    return row;
  }

  function imageFilename(item, image, index) {
    const stem = Core.sanitizeFilename((item.author ? item.author + '_' : '') + item.title).slice(0, 65) +
      '_image_' + String(index + 1).padStart(2, '0');
    return Core.sanitizeFilename(stem) + Core.mediaExtension(image.url, 'image');
  }

  async function downloadAllImages(item, row) {
    const old = row.textContent;
    const items = item.images.map((image, index) => ({
      site, id: item.id, kind: 'image', url: image.url, filename: imageFilename(item, image, index)
    }));
    row.textContent = '正在提交图集…';
    const result = await chrome.runtime.sendMessage({ type: 'download_gallery', site, items });
    row.textContent = result?.ok ? '已提交，可在扩展中查看进度' : result?.error || '未能提交图集';
    setTimeout(() => { row.textContent = old; }, 2200);
  }

  function showMenu(media, wrap) {
    closeMenus();
    const menu = document.createElement('div');
    menu.className = 'mimi-dl-v2-menu';
    Object.assign(menu.style, {
      position: 'absolute', top: '38px', width: '220px', padding: '7px',
      background: 'rgba(22,22,26,.97)', color: '#fff', borderRadius: '11px', zIndex: '2147483647',
      boxShadow: '0 8px 28px rgba(0,0,0,.45)', boxSizing: 'border-box', maxHeight: '70vh', overflowY: 'auto'
    });
    Object.assign(menu.style, site === 'xhs' ? { left: '0' } : { right: '0' });
    if (site === 'youtube') {
      wrap.appendChild(menu);
      youtubeMenu(menu);
      return;
    }
    const item = itemForMedia(media);
    if (!item) {
      const waiting = document.createElement('div');
      waiting.textContent = '正在识别这条内容…';
      waiting.style.cssText = 'padding:10px;color:#bbb;font-size:13px;';
      menu.appendChild(waiting);
      if (site !== 'tiktok') {
        setTimeout(() => {
          if (waiting.isConnected) waiting.textContent = '还没识别到当前作品，请播放几秒后重新打开菜单。';
        }, 4500);
        try { window.postMessage({ [RESCAN]: true }, location.origin); } catch (_) {}
      }
    } else {
      const openingUrl = location.href;
      function action(label, fn, accent) {
        return menuRow(label, async row => {
          const latest = itemForMedia(media);
          if (!media.isConnected || !menu.isConnected || location.href !== openingUrl ||
              !latest || latest.id !== item.id || latest !== item) {
            row.textContent = '作品或画质已变化，请重新打开菜单';
            return;
          }
          if (row.disabled) return;
          row.disabled = true;
          try { await fn(row); }
          catch (_) { row.textContent = '未能开始下载，请刷新后重试'; }
          finally { row.disabled = false; }
        }, accent);
      }
      const title = document.createElement('div');
      title.textContent = item.title || '未命名作品';
      title.style.cssText = 'padding:5px 8px 7px;color:#bbb;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border-bottom:1px solid rgba(255,255,255,.1);margin-bottom:4px;';
      menu.appendChild(title);
      item.videos.slice(0, 3).forEach(videoOption => {
        const filename = Core.sanitizeFilename((item.author ? item.author + '_' : '') + item.title + '_' + videoOption.label) + '.mp4';
        menu.appendChild(action('🎬 ' + videoOption.label + '  ↓', async row => {
          const old = row.textContent;
          row.textContent = '正在开始下载…';
          const result = await download(videoOption.url, filename, 'video').catch(() => null);
          row.textContent = result && result.ok ? '已开始下载 ✓' : '下载失败';
          setTimeout(() => { row.textContent = old; }, 1400);
        }));
      });
      if (item.images.length && !item.imagesComplete) {
        const hint = document.createElement('div');
        hint.style.cssText = 'font-size:12px;color:#ffd39b;padding:6px 8px;';
        hint.textContent = item.imageCount ? '已识别 ' + item.images.length + ' / ' + item.imageCount + ' 张' : '图片总数待确认';
        menu.appendChild(hint);
      }
      if (item.images.length > 1) {
        const label = item.imagesComplete ? '一键下载全部图片' : '下载已识别图片';
        menu.appendChild(action('🖼 ' + label + ' (' + item.images.length + ')', row => downloadAllImages(item, row), '#ffd39b'));
      }
      item.images.forEach((image, index) => {
        menu.appendChild(action('🖼 下载图片 ' + (index + 1) + ' / ' + item.images.length + '  ↓', async row => {
          const old = row.textContent;
          row.textContent = '正在开始下载…';
          const result = await download(image.url, imageFilename(item, image, index), 'image').catch(() => null);
          row.textContent = result && result.ok ? '已开始下载 ✓' : '下载失败';
          setTimeout(() => { row.textContent = old; }, 1400);
        }, '#ffd39b'));
      });
      item.audios.slice(0, 1).forEach(audio => {
        const filename = Core.sanitizeFilename((item.author ? item.author + '_' : '') + item.title + '_audio') + Core.mediaExtension(audio.url, 'audio');
        menu.appendChild(action('🔊 下载音频  ↓', row => download(audio.url, filename, 'audio').then(result => {
          row.textContent = result && result.ok ? '已开始下载 ✓' : '下载失败';
        }), '#a9d7ff'));
      });
      if (item.thumb && !item.images.length) {
        const filename = Core.sanitizeFilename((item.author ? item.author + '_' : '') + item.title + '_cover') + Core.mediaExtension(item.thumb, 'image');
        menu.appendChild(action('🖼 下载封面  ↓', row => download(item.thumb, filename, 'image').then(result => {
          row.textContent = result && result.ok ? '已开始下载 ✓' : '下载失败';
        }), '#ffd39b'));
      }
    }
    wrap.appendChild(menu);
  }

  function overlayHost(media) {
    if (site === 'youtube') return media.closest('.html5-video-player, #movie_player, #shorts-player');
    if (site === 'x') return media.closest('[data-testid="videoPlayer"]') || media.parentElement;
    return media.parentElement;
  }

  function addOverlay(media) {
    const existing = overlayByMedia.get(media);
    if (existing?.isConnected && media.tagName !== 'IMG') return;
    const rect = media.getBoundingClientRect();
    const large = rect.width >= 120 && rect.height >= 90;
    if (media.tagName === 'IMG') {
      if (!large || !itemForMedia(media)) {
        existing?.remove();
        if (large && site !== 'tiktok') {
          unmatchedImages.add(media);
          if (unmatchedImages.size > 300) unmatchedImages.delete(unmatchedImages.values().next().value);
        } else unmatchedImages.delete(media);
        return;
      }
      unmatchedImages.delete(media);
      if (existing?.isConnected) return;
    }
    if (!large) return;
    const hostElement = overlayHost(media);
    if (!hostElement) return;
    const sibling = [...hostElement.children].find(child => mediaByOverlay.has(child));
    if (sibling) {
      const previous = mediaByOverlay.get(sibling);
      if (previous?.isConnected && previous.parentElement === media.parentElement &&
          previous.getBoundingClientRect().width >= 120) return;
      sibling.remove();
    }
    if (site !== 'youtube' && site !== 'tiktok' && getComputedStyle(hostElement).position === 'static') hostElement.style.position = 'relative';
    const wrap = document.createElement('div');
    wrap.className = 'mimi-dl-v2-wrap';
    Object.assign(wrap.style, { position: 'absolute', top: '10px', zIndex: '2147483646' });
    Object.assign(wrap.style, site === 'xhs' ? { left: '10px' } : { right: '10px' });
    const button = document.createElement('button');
    button.type = 'button';
    button.title = site === 'youtube' ? '下载 YouTube 视频' : '下载视频或图片';
    button.setAttribute('aria-label', button.title);
    if (site === 'youtube') {
      if (location.pathname.startsWith('/shorts/')) wrap.style.top = '56px';
      wrap.addEventListener('mousedown', event => event.stopPropagation());
      wrap.addEventListener('click', event => event.stopPropagation());
    }
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    Object.assign(icon.style, { width: '20px', height: '20px', display: 'block', pointerEvents: 'none' });
    const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    arrow.setAttribute('d', 'M12 4v12m-5-5 5 5 5-5');
    arrow.setAttribute('fill', 'none');
    arrow.setAttribute('stroke', 'currentColor');
    arrow.setAttribute('stroke-width', '2.4');
    arrow.setAttribute('stroke-linecap', 'round');
    arrow.setAttribute('stroke-linejoin', 'round');
    icon.appendChild(arrow);
    button.appendChild(icon);
    Object.assign(button.style, {
      width: '36px', height: '36px', border: '1px solid rgba(255,255,255,.35)', borderRadius: '50%',
      background: 'linear-gradient(135deg,#6d5cff,#ff5c8a)', color: '#fff', cursor: 'pointer',
      display: 'grid', placeItems: 'center', boxSizing: 'border-box', padding: '0',
      appearance: 'none', WebkitAppearance: 'none', boxShadow: '0 4px 14px rgba(0,0,0,.35)'
    });
    button.addEventListener('click', async event => {
      if (!event.isTrusted) return;
      event.preventDefault();
      event.stopPropagation();
      const open = wrap.querySelector('.mimi-dl-v2-menu');
      if (open) { open.remove(); return; }
      if (site === 'tiktok') {
        showMenu(media, wrap);
        const pendingMenu = wrap.querySelector('.mimi-dl-v2-menu');
        const targetId = extractShortVideoId(media);
        try {
          await captureTikTok();
          if (wrap.isConnected && pendingMenu.isConnected && media === tiktokMedia) {
            if (targetId !== extractShortVideoId(media)) { pendingMenu.textContent = '视频已切换，请重新点击下载。'; return; }
            showMenu(media, wrap);
            if (!itemForMedia(media)) wrap.querySelector('.mimi-dl-v2-menu').textContent = '未识别到这条作品，请打开作品详情后再试。';
          }
        } catch (_) {
          const menu = wrap.querySelector('.mimi-dl-v2-menu');
          if (wrap.isConnected && menu) menu.textContent = '识别失败，请刷新页面后重试。';
        }
      } else showMenu(media, wrap);
    });
    wrap.appendChild(button);
    if (site === 'tiktok') {
      document.documentElement.appendChild(wrap);
      tiktokWrap = wrap;
      wrap.style.position = 'fixed';
      positionTikTokOverlay();
    } else hostElement.appendChild(wrap);
    overlayByMedia.set(media, wrap);
    mediaByOverlay.set(wrap, media);
  }

  // Discover once on startup/manual refresh, then handle only changed media.
  function queueOverlay(media) {
    if (!floatOn || (media.tagName !== 'VIDEO' && (site === 'x' || media.tagName !== 'IMG'))) return;
    pendingMedia.add(media);
    if (!scanTimer) scanTimer = setTimeout(flushOverlays, 90);
  }

  function flushOverlays() {
    scanTimer = 0;
    for (const media of pendingMedia) {
      if (floatOn && media.isConnected !== false) addOverlay(media);
      else unmatchedImages.delete(media);
    }
    pendingMedia.clear();
  }

  function scheduleScan() {
    if (!floatOn || site === 'tiktok' || !document.documentElement) return;
    document.querySelectorAll(site === 'x' ? 'video' : 'video, img').forEach(queueOverlay);
  }

  function onMutations(records) {
    if (!floatOn) return;
    const selector = site === 'x' ? 'video' : 'video, img';
    for (const record of records) {
      if (record.type === 'attributes') {
        queueOverlay(record.target);
        continue;
      }
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1 || node.closest?.('.mimi-dl-v2-wrap')) continue;
        if (node.matches?.(selector)) queueOverlay(node);
        else node.querySelectorAll?.(selector).forEach(queueOverlay);
      }
      // Some players replace only the overlay, keeping the same video node.
      for (const node of record.removedNodes) {
        if (node.nodeType !== 1) continue;
        if (!node.isConnected) {
          overlayByMedia.get(node)?.remove();
          unmatchedImages.delete(node);
        }
        const media = mediaByOverlay.get(node);
        if (media?.isConnected) queueOverlay(media);
      }
    }
  }

  function clearOverlays() {
    unmatchedImages.clear();
    pendingMedia.clear();
    document.querySelectorAll('.mimi-dl-v2-wrap').forEach(node => node.remove());
  }

  async function captureTikTok() {
    if (tiktokCapture) return tiktokCapture;
    const pageUrl = location.href;
    tiktokCapture = (async () => {
      const result = await chrome.runtime.sendMessage({ type: 'tiktok_capture' });
      if (!result || !result.ok) throw new Error(result && result.error || '识别失败');
      if (location.href !== pageUrl) throw new Error('页面已切换');
      const next = safePayload(result.payload);
      if (!next || next.pageUrl !== pageUrl) throw new Error('页面数据不匹配');
      cached = next;
      mediaIndex = indexMedia(next);
      return next;
    })().finally(() => { tiktokCapture = null; });
    return tiktokCapture;
  }

  function positionTikTokOverlay() {
    if (!tiktokWrap || !tiktokMedia) return;
    const rect = tiktokMedia.getBoundingClientRect();
    const visible = tiktokMedia.isConnected && rect.width >= 120 && rect.height >= 90 && rect.bottom > 50 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
    tiktokWrap.style.display = visible ? '' : 'none';
    if (!visible) return;
    tiktokWrap.style.top = Math.max(10, rect.top + 10) + 'px';
    tiktokWrap.style.right = Math.max(10, innerWidth - rect.right + 10) + 'px';
  }

  function selectTikTokMedia(media) {
    if (!floatOn || !media || !media.isConnected) return;
    const rect = media.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 90 || rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth) return;
    if (media === tiktokMedia && tiktokWrap && tiktokWrap.isConnected) { positionTikTokOverlay(); return; }
    if (tiktokWrap) tiktokWrap.remove();
    tiktokWrap = null;
    tiktokMedia = media;
    addOverlay(media);
  }

  function startTikTokControls() {
    // No MutationObserver, polling, history patch, image scan, or media/player changes.
    document.addEventListener('playing', event => {
      if (event.target && event.target.tagName === 'VIDEO') selectTikTokMedia(event.target);
    }, true);
    document.addEventListener('pointerover', event => {
      if (!event.isTrusted || event.target.closest?.('.mimi-dl-v2-wrap')) return;
      positionTikTokOverlay();
      const card = event.target.closest?.('video,[data-e2e="feed-video"],[data-e2e="recommend-list-item-container"],[data-e2e="browse-video"],[id^="xgwrapper-"]');
      const video = card && (card.tagName === 'VIDEO' ? card : card.querySelector('video'));
      if (video) { selectTikTokMedia(video); return; }
      if (event.target.tagName === 'IMG') {
        const item = itemForMedia(event.target);
        if (item && item.images.some(image => sameMediaImage(event.target.currentSrc || event.target.src, image.url))) selectTikTokMedia(event.target);
      }
    }, { passive: true });
    let frame = 0;
    const position = () => {
      if (!tiktokWrap || frame) return;
      frame = requestAnimationFrame(() => { frame = 0; positionTikTokOverlay(); });
    };
    document.addEventListener('scroll', position, { capture: true, passive: true });
    addEventListener('resize', position, { passive: true });
    document.addEventListener('click', event => {
      if (!event.target.closest?.('.mimi-dl-v2-wrap') && tiktokWrap) tiktokWrap.querySelector('.mimi-dl-v2-menu')?.remove();
    }, true);
  }

  function refreshOpenMenus() {
    document.querySelectorAll('.mimi-dl-v2-menu').forEach(menu => {
      const wrap = menu.parentElement;
      const media = mediaByOverlay.get(wrap);
      if (!media) return;
      if (!itemForMedia(media)) {
        if (menu.querySelector('button')) menu.remove();
        return;
      }
      menu.remove();
      showMenu(media, wrap);
    });
  }

  chrome.storage.local.get({ mimi_float: true }, result => {
    floatOn = !!result.mimi_float;
    settingsReady = true;
    if (floatOn && controlsReady) scheduleScan();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.mimi_float) return;
    floatOn = !!changes.mimi_float.newValue;
    if (floatOn) scheduleScan(); else clearOverlays();
  });

  addEventListener('message', event => {
    if (site === 'tiktok') return;
    if (event.source !== window || event.origin !== location.origin || !event.data || !event.data[TAG]) return;
    const next = safePayload(event.data);
    if (!next) return;
    cached = next;
    mediaIndex = indexMedia(next);
    refreshOpenMenus();
    if (site !== 'x') {
      for (const image of unmatchedImages) {
        if (image.isConnected === false) unmatchedImages.delete(image);
        else if (byAddress(image.currentSrc || image.src)) queueOverlay(image);
      }
    }
    try {
      chrome.runtime.sendMessage({ ...next, type: 'mimi_items' }).catch(() => {});
    } catch (_) {}
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== 'object') return;
    if (site === 'tiktok' && (message.type === 'get_items' || message.type === 'rescan')) {
      captureTikTok().then(() => {
        const active = activeMedia();
        if (active) selectTikTokMedia(active.media);
        sendResponse(currentSnapshot(active));
      }).catch(error => sendResponse({ site, siteName: 'TikTok', pageUrl: location.href, ver: Core.VERSION, items: [], error: error.message }));
      return true;
    }
    if (message.type === 'get_items') {
      if (!cached.items.length || cached.pageUrl !== location.href) {
        try { window.postMessage({ [RESCAN]: true }, location.origin); } catch (_) {}
      }
      sendResponse(currentSnapshot());
      return true;
    }
    if (message.type === 'rescan') {
      try { window.postMessage({ [RESCAN]: true }, location.origin); } catch (_) {}
      scheduleScan();
      sendResponse({ ok: true });
      return true;
    }
  });

  function startObserver() {
    if (!document.documentElement) return;
    const observer = new MutationObserver(onMutations);
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset', 'poster'] });
    for (const type of ['playing', 'loadedmetadata', 'load']) {
      document.addEventListener(type, event => queueOverlay(event.target), true);
    }
    document.addEventListener('pointerover', event => {
      const media = event.target.closest?.('video,img,[data-testid="videoPlayer"]');
      if (media) queueOverlay(media.tagName === 'DIV' ? media.querySelector('video') || media : media);
    }, { passive: true });
    document.addEventListener('click', event => {
      if (!event.target.closest || !event.target.closest('.mimi-dl-v2-wrap')) closeMenus();
    }, true);
    controlsReady = true;
    if (settingsReady && floatOn) scheduleScan();
  }

  if (site === 'tiktok') { startTikTokControls(); return; }
  if (document.documentElement) startObserver();
  else document.addEventListener('DOMContentLoaded', startObserver, { once: true });
})();
