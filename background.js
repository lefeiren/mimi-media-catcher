/* 咪咪抓视频 - 后台下载与批量任务 */
importScripts('shared/core.js', 'shared/youtube.js');

const Core = self.MimiCore;
const JOB_KEY = 'mimi_batch';
const tiktokCaptures = new Map();

function captureTikTok(tabId) {
  if (tiktokCaptures.has(tabId)) return tiktokCaptures.get(tabId);
  const pending = (async () => {
    const tab = await chrome.tabs.get(tabId);
    if (Core.siteFromUrl(tab.url) !== 'tiktok') throw new Error('当前页面不是 TikTok');
    const results = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] }, world: 'MAIN',
      files: ['shared/core.js', 'content/inject.js']
    });
    const payload = results && results[0] && results[0].result;
    const latest = await chrome.tabs.get(tabId);
    if (latest.url !== tab.url || !payload || payload.pageUrl !== latest.url || payload.site !== 'tiktok') {
      throw new Error('页面已切换，请重新识别');
    }
    return payload;
  })().finally(() => tiktokCaptures.delete(tabId));
  tiktokCaptures.set(tabId, pending);
  return pending;
}

function normalizedFilename(filename, kind) {
  const fallbackExt = kind === 'audio' ? '.mp3' : kind === 'image' ? '.jpg' : '.mp4';
  const match = String(filename || '').match(/\.(mp4|m4a|mp3|jpg|jpeg|png|webp|avif)$/i);
  const ext = match ? '.' + match[1].toLowerCase() : fallbackExt;
  const stem = match ? String(filename).slice(0, -match[0].length) : String(filename || 'video');
  return Core.sanitizeFilename(stem) + ext;
}

function senderIsTrusted(sender, site, allowContent) {
  if (!sender || sender.id !== chrome.runtime.id) return false;
  const extensionRoot = chrome.runtime.getURL('');
  if (sender.url && sender.url.startsWith(extensionRoot)) return true;
  if (!allowContent || sender.frameId !== 0 || !sender.tab?.url || !site) return false;
  return Core.siteFromUrl(sender.tab.url) === site && Core.siteFromUrl(sender.url) === site &&
    sender.url.startsWith('https://') && sender.tab.url.startsWith('https://');
}

function doDownload(url, filename, site, kind) {
  return new Promise(resolve => {
    if (!site || !Core.isAllowedMediaUrl(url, site)) {
      resolve({ ok: false, error: '下载地址不在允许的媒体域名中' });
      return;
    }
    chrome.downloads.download({
      url,
      filename: normalizedFilename(filename, kind),
      conflictAction: 'uniquify',
      saveAs: false
    }, id => {
      if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
      else if (!Number.isInteger(id)) resolve({ ok: false, error: 'Chrome 未能启动下载' });
      else resolve({ ok: true, id, state: 'in_progress' });
    });
  });
}

// The worker accepts a mixed list of files and posts, from extension UI only.
// Keep a single owner until its final storage write has completed.
const BATCH_LIMIT = 2000;
const RETRY_KEY = 'mimi_retry';
let activeBatch = null;
let batchLock = Promise.resolve();
function exclusive(fn) {
  const next = batchLock.then(fn);
  batchLock = next.catch(() => {});
  return next;
}

function pageTarget(raw, allowShort = true) {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
  const site = Core.siteFromHost(url.hostname);
  const host = url.hostname;
  const slug = /^\/[\w-]+\/?$/.test(url.pathname);
  const short = (site === 'douyin' && host === 'v.douyin.com' && slug) ||
    (site === 'tiktok' && ((['vt.tiktok.com', 'vm.tiktok.com'].includes(host) && slug) ||
      (host === 'www.tiktok.com' && /^\/t\/[\w-]+\/?$/.test(url.pathname))));
  if (short && allowShort) return { site, pageUrl: url.href, id: '' };
  if (!/^(?:(?:www|m)\.)?(?:douyin|tiktok|xiaohongshu)\.com$/.test(host)) return null;
  if (site === 'douyin' && !/^\/(?:(?:video|note)\/\d+|user\/[^/]+|jingxuan|recommend|follow|friends?|discover|search\/[^/]+)?\/?$/.test(url.pathname)) return null;
  const id = Core.extractContentId(url.href, site);
  return id ? { site, pageUrl: url.href, id } : null;
}

function planBatch(input) {
  if (!Array.isArray(input) || !input.length) throw Error('没有可用的下载项目');
  if (input.length > BATCH_LIMIT) throw Error('一次最多 2000 项，请分批选择。本次未提交。');
  return input.map((entry, i) => {
    if (entry?.pageUrl) {
      let target;
      try { target = pageTarget(entry.pageUrl); } catch (_) {}
      if (target && (!entry.site || entry.site === target.site) && (!entry.id || String(entry.id) === target.id)) return target;
    } else if (['tiktok','douyin','xhs'].includes(entry?.site) && Core.isAllowedMediaUrl(entry.url, entry.site)) {
      const kind = ['image','audio'].includes(entry.kind) ? entry.kind : 'video';
      const id = /^[\w-]{1,100}$/.test(entry.id || '') ? String(entry.id) : '';
      return { site: entry.site, url: entry.url, id, kind, filename: normalizedFilename(entry.filename, kind) };
    }
    throw Error('第 ' + (i + 1) + ' 项不是受支持的 HTTPS 作品或媒体地址，本次未提交。');
  });
}

function exactItem(message, site, id) {
  if (!id || message?.site !== site || !Array.isArray(message.items)) return null;
  const item = message.items.find(it => String(it?.id) === id);
  return item && (item.videos?.length || item.images?.length) ? item : null;
}

function isGallery(item) {
  return item.mediaType === 'image' || (!item.videos?.length && item.images?.length);
}
function galleryReady(item) {
  if (!isGallery(item)) return true;
  const n = item.images?.length || 0;
  return n > 0 && (item.imageCount ? n === item.imageCount : item.imagesComplete === true);
}

function waitForExactItem(tabId, site, targetId) {
  return new Promise((resolve, reject) => {
    let partial, stable, lastCount = 0;
    const timer = setTimeout(() => finish(partial), 25000);
    function finish(item) {
      clearTimeout(timer);
      clearTimeout(stable);
      chrome.runtime.onMessage.removeListener(onMessage);
      if (item) resolve(item);
      else reject(Error('等待当前作品识别超时'));
    }
    function onMessage(message, sender) {
      if (sender.id !== chrome.runtime.id || sender.tab?.id !== tabId || sender.frameId !== 0 || message?.type !== 'mimi_items') return;
      const id = Core.extractContentId(sender.tab.url, site);
      if (!id || (targetId && targetId !== id) || Core.extractContentId(message.pageUrl, site) !== id) return;
      const item = exactItem(message, site, id);
      if (!item) return;
      if (galleryReady(item)) return finish(item);
      // DOM images can arrive ahead of the actual gallery. Never label a
      // settled DOM-only sample as complete when the count is unknown.
      if (!partial || item.images?.length >= lastCount) partial = item;
      if (item.imageCount || item.images?.length !== lastCount) {
        clearTimeout(stable);
        lastCount = item.images?.length || 0;
        if (!item.imageCount) stable = setTimeout(() => finish(partial), 4000);
      }
    }
    chrome.runtime.onMessage.addListener(onMessage);
  });
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitForTikTokItem(tabId, targetId) {
  // Only a user-started temporary job may trigger repeated TikTok captures.
  let partial;
  for (let attempt = 0; attempt < 17; attempt++) {
    const tab = await chrome.tabs.get(tabId);
    const id = Core.extractContentId(tab.url, 'tiktok');
    if (tab.status === 'complete' && id && (!targetId || targetId === id)) {
      const item = exactItem(await captureTikTok(tabId), 'tiktok', id);
      if (item && galleryReady(item)) return item;
      if (item) partial = item;
    }
    await sleep(1500);
  }
  if (partial) return partial;
  throw Error('等待 TikTok 作品识别超时');
}

async function resolvePost(task) {
  const {site, pageUrl, id} = task;
  const tab = await chrome.tabs.create({ url: pageUrl, active: false });
  try {
    const item = await (site === 'tiktok' ? waitForTikTokItem(tab.id, id) : waitForExactItem(tab.id, site, id));
    const current = await chrome.tabs.get(tab.id);
    const target = pageTarget(current.url, false);
    if (!target || target.site !== site || target.id !== String(item.id) || (id && id !== target.id)) throw Error('作品已切换');
    const stem = Core.sanitizeFilename((item.author ? item.author + '_' : '') + (item.title || target.id)).slice(0, 63);
    const files = [];
    if (isGallery(item)) {
      if (!Array.isArray(item.images) || item.images.length > Core.MAX_IMAGES) throw Error('图集数量异常');
      for (const [index, image] of item.images.entries()) {
        const filename = stem + '_image_' + String(index + 1).padStart(2,'0') + Core.mediaExtension(image.url, 'image');
        files.push({site, id:target.id, url:image.url, kind:'image', filename});
      }
    } else if (item.videos?.length) {
      const video = item.videos[0];
      files.push({site, id:target.id, url:video.url, kind:'video', filename:stem + '_' + (video.label || '高清') + '.mp4'});
    }
    return { files: planBatch(files), uncertain: !galleryReady(item), expected: Number(item.imageCount) || 0 };
  } finally {
    // A tab that the user has repurposed must not be closed by an old job.
    try {
      const current = await chrome.tabs.get(tab.id);
      if (!current.active && Core.siteFromUrl(current.url) === site &&
          (!id || Core.extractContentId(current.url, site) === id || current.url === pageUrl)) await chrome.tabs.remove(tab.id);
    } catch (_) {}
  }
}

function updateCount(job) {
  const list = job.results;
  job.succeeded = list.filter(r => r.status === '成功').length;
  job.failed = list.filter(r => r.status.startsWith('失败')).length;
  job.pending = list.length - job.succeeded - job.failed;
  job.done = job.succeeded + job.failed;
  job.updatedAt = Date.now();
}

const pendingIds = new Set();
async function persist(job) {
  updateCount(job);
  pendingIds.clear();
  for (const r of job.results) {
    if (r.downloadId != null && r.status.startsWith('待确认')) pendingIds.add(r.downloadId);
  }
  await chrome.storage.local.set({ [JOB_KEY]: job });
}

function label(task) {
  return task.site + (task.id ? ' / ' + task.id : '');
}

function setResult(record, state) {
  record.inProgress = state === 'in_progress';
  record.status = state === 'complete' ? '成功' :
    state === 'interrupted' ? '失败: Chrome 已中断下载' : '待确认: 请查看 Chrome 下载记录';
}

async function downloadState(id) {
  try { return (await chrome.downloads.search({id}))[0]?.state; } catch (_) { return null; }
}

// Subscribe first and query immediately to catch tiny files that already finished.
// A slow transfer remains pending. Checkpoints keep the worker alive while waiting.
function waitForReceipt(id) {
  return new Promise(resolve => {
    let timer, stopped = false, polls = 0;
    function finish(state) {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      chrome.downloads.onChanged.removeListener(changed);
      resolve(state);
    }
    function changed(delta) {
      if (delta.id === id && ['complete','interrupted'].includes(delta.state?.current)) finish(delta.state.current);
    }
    async function check() {
      const state = await downloadState(id);
      if (stopped) return;
      if (state !== 'in_progress' || polls++ >= 4) finish(state);
      else timer = setTimeout(check, 15000);
    }
    chrome.downloads.onChanged.addListener(changed);
    check();
  });
}

async function refreshPending(job) {
  for (const r of job.results) {
    if (r.downloadId != null && r.status.startsWith('待确认')) setResult(r, await downloadState(r.downloadId));
  }
}

async function refreshBatch() {
  if (activeBatch) return;
  const job = (await chrome.storage.local.get(JOB_KEY))[JOB_KEY];
  if (!job) return;
  if (job.schema !== 2) {
    // Migrate only safe fields. Old versions marked a submitted file as saved.
    const results = (Array.isArray(job.results) ? job.results : []).map(r => ({
      url: Core.siteFromUrl(r?.url) || '',
      filename: String(r?.filename || '').slice(0, 120),
      status: r?.status === '成功' ? '待确认: 旧版记录' : '失败: 旧版记录'
    }));
    await persist({ id: job.id || crypto.randomUUID(), schema: 2, running: false,
      total: Math.max(Number(job.total) || 0, results.length), results, retryable: 0,
      error: '旧版记录仅表示已提交，请在 Chrome 下载记录中核对。' });
    return;
  }
  let changed = false;
  if (job.running) {
    job.running = false;
    job.error = '后台已重启。已提交的文件已重新核对，其余项目请重新选择。';
    changed = true;
  }
  if (job.pending) {
    await refreshPending(job);
    const retry = (await chrome.storage.session?.get(RETRY_KEY))?.[RETRY_KEY];
    if (retry?.id === job.id && retry.waiting?.length) {
      const states = new Map(job.results.map(r => [r.downloadId, r.status]));
      retry.waiting = retry.waiting.filter(({ id, task }) => {
        const status = states.get(id) || '';
        if (status.startsWith('失败')) retry.tasks.push(task);
        return status.startsWith('待确认');
      });
      await saveRetry(job, retry.tasks, retry.waiting);
    }
    changed = true;
  }
  if (job.retryable && !(await retryList(job.id)).length) {
    job.retryable = 0;
    changed = true;
  }
  if (changed) await persist(job);
}

// Only failed and unresolved entries need private, session-only retry data.
async function saveRetry(job, tasks, waiting) {
  if (!chrome.storage.session) return;
  try {
    if (tasks.length || waiting.length) {
      await chrome.storage.session.set({ [RETRY_KEY]: { id: job.id, tasks, waiting } });
    } else await chrome.storage.session.remove(RETRY_KEY);
    job.retryable = tasks.length;
  } catch (_) { job.error = '重试列表未能保存，请重新选择失败项。'; }
}
async function retryList(jobId) {
  const entry = (await chrome.storage.session?.get(RETRY_KEY))?.[RETRY_KEY];
  return entry?.id === jobId ? entry.tasks : [];
}

async function runBatch(job, tasks) {
  const failed = [], unresolved = [];
  function recordFailure(task, message) {
    job.results.push({ url: label(task), filename: task.filename || '', status: '失败: ' + message });
    failed.push(task);
  }
  async function submit(task) {
    const started = await doDownload(task.url, task.filename, task.site, task.kind);
    if (!started.ok) return recordFailure(task, 'Chrome 未能开始下载');
    const record = { downloadId: started.id, url: label(task), filename: task.filename, status: '待确认: 下载中' };
    job.results.push(record);
    const waiting = waitForReceipt(started.id);
    await persist(job);
    const state = await waiting;
    setResult(record, state);
    if (state === 'interrupted') failed.push(task);
    else if (state !== 'complete') unresolved.push({ record, task });
  }
  try {
    for (const [index, task] of tasks.entries()) {
      if (index) await sleep(task.pageUrl ? 800 : 350);
      if (task.pageUrl) {
        let post;
        try { post = await resolvePost(task); } catch (_) {
          recordFailure(task, '未能确认当前作品，请打开详情页后重试');
          await persist(job);
          continue;
        }
        if (job.total + post.files.length - 1 > BATCH_LIMIT) {
          recordFailure(task, '展开后的文件超过 2000 项，请分批选择');
          await persist(job);
          continue;
        }
        job.total += post.files.length - 1;
        if (post.uncertain) {
          const count = post.files.length + (post.expected ? ' / ' + post.expected : '') + ' 张';
          job.warnings.push(label(task) + ' 识别到 ' + count + '，图集完整性未确认');
          job.error = job.warnings.length + ' 篇图集未确认完整，请核对作品。';
        }
        for (const [i, file] of post.files.entries()) {
          if (i) await sleep(250);
          await submit(file);
        }
      } else await submit(task);
      if (index + 1 < tasks.length) await persist(job);
    }
    await refreshPending(job);
    const waiting = [];
    for (const { record, task } of unresolved) {
      if (record.status.startsWith('失败')) failed.push(task);
      else if (record.status.startsWith('待确认')) waiting.push({ id: record.downloadId, task });
    }
    await saveRetry(job, failed, waiting);
  } catch (_) {
    job.error = '批量任务已中断。请核对下载记录后重新选择未完成的项目。';
  } finally {
    await exclusive(async () => {
      if (activeBatch !== job) return;
      job.running = false;
      try { await persist(job); } finally { activeBatch = null; }
    });
  }
}

async function startBatch(message) {
  if (activeBatch) throw Error('已有批量任务正在运行');
  let input = message.items;
  if (message.type === 'batch') input = Array.isArray(message.urls) && message.urls.map(pageUrl => ({pageUrl}));
  if (message.type === 'retry_batch') {
    const job = (await chrome.storage.local.get(JOB_KEY))[JOB_KEY];
    if (!job || job.id !== message.jobId || job.running) throw Error('原任务已变化，请刷新后重试');
    input = await retryList(job.id);
  }
  const tasks = planBatch(input);
  await refreshBatch();
  const previous = (await chrome.storage.local.get(JOB_KEY))[JOB_KEY];
  if (previous?.pending && previous.results.some(r => r.inProgress)) throw Error('上次下载仍在进行，请稍后再试');
  const job = {
    id: crypto.randomUUID(), schema: 2, mode: message.type, running: true, total: tasks.length,
    results: [], warnings: [], retryable: 0,
    postCount: new Set(tasks.map((t,i) => t.id ? label(t) : '#' + i)).size
  };
  await chrome.storage.session?.remove(RETRY_KEY);
  await persist(job);
  activeBatch = job;
  runBatch(job, tasks).catch(() => {});
  return { ok: true, jobId: job.id };
}

// Reconcile after a suspended worker wakes. Only our own recorded IDs are queried.
if (chrome.storage?.local && chrome.downloads?.onChanged) {
  const reconcile = () => exclusive(refreshBatch).catch(() => {});
  reconcile();
  chrome.downloads.onChanged.addListener(delta => {
    if (!['complete','interrupted'].includes(delta.state?.current)) return;
    if (typeof recoverYouTubeDownload === 'function') recoverYouTubeDownload(delta.id).catch(() => {});
    if (!activeBatch && pendingIds.has(delta.id)) reconcile();
  });
}

let openingBlobDocument;
async function ensureBlobDocument() {
  if (!openingBlobDocument) {
    openingBlobDocument = (async () => {
      const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
      if (!contexts.length) await chrome.offscreen.createDocument({
        url: 'offscreen.html', reasons: ['BLOBS'], justification: '临时保存已合并的 MP4，Chrome 下载完成后释放。'
      });
    })().finally(() => { openingBlobDocument = null; });
  }
  return openingBlobDocument;
}

async function saveYouTubeFile(message, sender) {
  const file = message.file;
  if (!senderIsTrusted(sender, 'youtube', true) || sender.frameId !== 0 ||
      !sender.tab || Core.siteFromUrl(sender.url) !== 'youtube' || Core.siteFromUrl(sender.tab.url) !== 'youtube' ||
      !(file instanceof Blob) || file.type !== 'video/mp4' || file.size < 32 || file.size > self.MimiYouTube.maxBytes + 32 * 1024 ** 2 ||
      await file.slice(4, 8).text() !== 'ftyp') throw new Error('仅支持保存当前页面生成的 MP4。');
  await ensureBlobDocument();
  const result = await chrome.runtime.sendMessage({ target: 'mp4_blob', type: 'create', file });
  const url = result?.url;
  if (!url?.startsWith('blob:' + chrome.runtime.getURL(''))) throw new Error('创建本地文件失败。');
  let id;
  try {
    id = await chrome.downloads.download({
      url, filename: normalizedFilename(message.filename, 'video').replace(/\.[^.]+$/, '.mp4'),
      conflictAction: 'uniquify', saveAs: false
    });
  } catch (_) {
    await releaseMP4(url);
    throw new Error('Chrome 无法保存文件，请检查下载设置。');
  }
  // Stop waiting in the UI after 20s, but keep the Blob until the download
  // actually completes or is interrupted. Search also covers instant saves.
  const state = await new Promise(resolve => {
    let done = false, pending = false;
    function changed(delta) {
      if (delta.id === id) finish(delta.state?.current);
    }
    function finish(value) {
      if (done || !['complete', 'interrupted'].includes(value)) return;
      done = true;
      clearTimeout(timer);
      chrome.downloads.onChanged.removeListener(changed);
      if (pending) recoverYouTubeDownload(id).catch(() => {});
      else releaseMP4(url).then(() => resolve(value));
    }
    let timer = setTimeout(() => {
      pending = true;
      pendingMP4.set(id, { url, expires: Date.now() + 580000 });
      persistPendingMP4();
      timer = setTimeout(() => finish('interrupted'), 580000);
      resolve('pending');
    }, 20000);
    chrome.downloads.onChanged.addListener(changed);
    chrome.downloads.search({ id }).then(items => finish(items[0]?.state)).catch(() => {});
  });
  return { ok: true, id, state };
}

async function releaseMP4(url) {
  await chrome.runtime.sendMessage({ target: 'mp4_blob', type: 'release', url }).catch(() => {});
}

// Only delayed saves need to survive worker suspension. Keep extension-local
// Blob identifiers in session memory, never source URLs or the files themselves.
const pendingMP4 = new Map();
const MP4_KEY = 'mimi_yt_pending';
function persistPendingMP4() {
  chrome.storage?.session?.set({ [MP4_KEY]: [...pendingMP4] }).catch(() => {});
}

async function recoverYouTubeDownload(id) {
  const entry = pendingMP4.get(id);
  if (!entry) return;
  pendingMP4.delete(id);
  persistPendingMP4();
  await releaseMP4(entry.url);
}

async function restorePendingMP4() {
  const saved = await chrome.storage.session.get(MP4_KEY);
  if (!Array.isArray(saved[MP4_KEY])) return;
  for (const [id, entry] of saved[MP4_KEY]) {
    if (!Number.isInteger(id) || !entry?.url?.startsWith('blob:' + chrome.runtime.getURL('')) ||
        !(entry.expires > Date.now())) continue;
    pendingMP4.set(id, entry);
    chrome.downloads.search({ id }).then(items => {
      if (!items.length || ['complete', 'interrupted'].includes(items[0].state)) return recoverYouTubeDownload(id);
    }).catch(() => {});
  }
  persistPendingMP4();
}
if (chrome.storage?.session) restorePendingMP4().catch(() => {});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target === 'mp4_blob') return;
  (async () => {
    if (!message || typeof message !== 'object') {
      sendResponse({ ok: false, error: '无效消息' });
      return;
    }
    if (message.type === 'youtube_file') {
      sendResponse(await saveYouTubeFile(message, sender));
      return;
    }
    if (message.type === 'youtube_info' || message.type === 'youtube_prepare') {
      const YT = self.MimiYouTube;
      if (!senderIsTrusted(sender, 'youtube', true) || !sender.tab || sender.frameId !== 0 ||
          Core.siteFromUrl(sender.url) !== 'youtube') throw new Error('来源不匹配');
      const tabId = sender.tab.id;
      // Chrome can retain the original document URL in MessageSender after a
      // same-document navigation (e.g. a channel opening Shorts). Match the
      // current tab and the exact originating document, not its initial path.
      const page = await chrome.tabs.get(tabId);
      const id = YT.videoId(page.url);
      if (!id || new URL(page.url).origin !== new URL(sender.url).origin) throw new Error('请先打开 YouTube 视频。');
      if (message.id !== id) throw new Error('视频已切换，请重新识别。');
      const [result] = await chrome.scripting.executeScript({
        target: sender.documentId ? { tabId, documentIds: [sender.documentId] } : { tabId, frameIds: [0] },
        world: 'MAIN', func: YT.readPlayer, args: [id]
      });
      const info = result?.result;
      const latest = await chrome.tabs.get(tabId);
      if (id !== YT.videoId(latest.url) || (sender.documentId && sender.documentId !== result?.documentId)) {
        throw new Error('视频已切换，请重新识别。');
      }
      if (info?.error) throw new Error(String(info.error).slice(0, 100));
      const selected = YT.select(info, id);
      if (!selected) throw new Error('没有可保存的 MP4 音视频组合，请确认已播放并尝试刷新。');
      if (message.type === 'youtube_info') {
        sendResponse({ ok: true, item: selected.item });
        return;
      }
      const video = selected.tracks.find(f => f.itag === message.itag);
      if (!video) throw new Error('画质已变化，请重新识别。');
      if (!message.loaded) {
        await chrome.scripting.executeScript({
          target: { tabId, documentIds: [result.documentId] }, world: 'ISOLATED',
          files: ['shared/yt-media.js', 'content/youtube-save.js']
        });
      }
      const filename = 'YouTube_' + Core.sanitizeFilename(selected.item.title).slice(0, 60) + '_' +
        Math.min(video.width, video.height) + 'p.mp4';
      sendResponse({ ok: true, job: { id, filename, video, audio: selected.audio, media: info.media, config: info.config } });
      return;
    }
    if (message.type === 'tiktok_capture') {
      if (!senderIsTrusted(sender, 'tiktok', true) || !sender.tab || sender.frameId !== 0 || Core.siteFromUrl(sender.url) !== 'tiktok') {
        sendResponse({ ok: false, error: '仅 TikTok 顶层页面可请求识别' });
        return;
      }
      sendResponse({ ok: true, payload: await captureTikTok(sender.tab.id) });
      return;
    }
    if (message.type === 'download') {
      if (!senderIsTrusted(sender, message.site, true)) {
        sendResponse({ ok: false, error: '消息来源不可信' });
        return;
      }
      sendResponse(await doDownload(message.url, message.filename, message.site, message.kind));
      return;
    }
    if (message.type === 'download_gallery') {
      // A trusted floating click may save one post, never arbitrary page links.
      const {site, items} = message;
      const id = Array.isArray(items) && items[0]?.id;
      const targetId = Core.extractContentId(sender.tab?.url, site);
      if (!sender.tab || !senderIsTrusted(sender, site, true) ||
          !['douyin','tiktok','xhs'].includes(site) || !id || !/^[\w-]{1,100}$/.test(id) ||
          (targetId && targetId !== id) || items.length > Core.MAX_IMAGES ||
          !items.every(t => t?.id === id && t.site === site && t.kind === 'image' && !t.pageUrl)) {
        sendResponse({ ok:false, error:'图集已变化，请重新识别' });
        return;
      }
      sendResponse(await exclusive(() => startBatch(message)));
      return;
    }
    if (['batch', 'download_many', 'retry_batch', 'refresh_batch'].includes(message.type)) {
      if (!senderIsTrusted(sender, '', false)) {
        sendResponse({ ok: false, error: '仅扩展界面可操作批量任务' });
        return;
      }
      if (message.type === 'refresh_batch') {
        await exclusive(refreshBatch);
        sendResponse({ ok: true });
      } else sendResponse(await exclusive(() => startBatch(message)));
      return;
    }
    if (message.type === 'open_sidepanel') {
      if (!senderIsTrusted(sender, Core.siteFromUrl(sender.tab && sender.tab.url), true) || !sender.tab) {
        sendResponse({ ok: false, error: '消息来源不可信' });
        return;
      }
      try {
        await chrome.sidePanel.open({ tabId: sender.tab.id });
        sendResponse({ ok: true });
      } catch (error) {
        sendResponse({ ok: false, error: String(error && error.message || error) });
      }
      return;
    }
    sendResponse({});
  })().catch(error => sendResponse({ ok: false, error: String(error && error.message || error) }));
  return true;
});
