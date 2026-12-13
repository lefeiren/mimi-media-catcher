/* 咪咪抓视频 · 弹窗 */
const $ = id => document.getElementById(id);
const UI = MimiUI;
const EXT_VER = chrome.runtime.getManifest().version;
const tabPage = $('tab-page');
const tabBatch = $('tab-batch');
const panePage = $('pane-page');
const paneBatch = $('pane-batch');
const profiles = UI.profileList({
  list: $('batch-page-list'), count: $('batch-count'), selectAll: $('sel-all'), download: $('btn-dl-selected'),
  previous: $('batch-prev'), next: $('batch-next'), pagination: $('batch-nav'), checkClass: 'item-check'
});
let pageRevision = 0;
let batchRevision = 0;
let pageTimer;
let batchEnabled = false;

function updateHeader(page) {
  updateJobPage(page);
  const pv = page?.ver;
  const footer = $('ver-foot');
  $('site-label').textContent = page?.siteName || '';
  footer.textContent = '扩展 v' + EXT_VER + (pv ? ' · 页面脚本 v' + pv : '');
  footer.classList.remove('stale');
  if (pv && pv !== EXT_VER) {
    footer.classList.add('stale');
    footer.textContent += ' → 请刷新页面后再试';
  }
  batchEnabled = UI.isProfile(page);
  tabBatch.style.display = batchEnabled ? '' : 'none';
  if (!batchEnabled && !paneBatch.classList.contains('hidden')) tabPage.click();
}

tabPage.onclick = () => {
  batchRevision++;
  tabPage.classList.add('active');
  tabBatch.classList.remove('active');
  panePage.classList.remove('hidden');
  paneBatch.classList.add('hidden');
  loadPage();
};
tabBatch.onclick = () => {
  if (!batchEnabled) return;
  clearTimeout(pageTimer);
  pageRevision++;
  tabBatch.classList.add('active');
  tabPage.classList.remove('active');
  paneBatch.classList.remove('hidden');
  panePage.classList.add('hidden');
  return loadBatchPage();
};

function mediaButtons(page, item) {
  const actions = document.createElement('div');
  actions.className = 'btns';
  const stem = UI.stem(page, item);
  // Capture the displayed post ID but never retain a signed URL as the download source.
  function add(label, run, style) {
    UI.button(actions, label, async () => {
      const current = await UI.snapshot();
      const fresh = UI.currentItem(current);
      if (!UI.samePage(current, page) || !item.id || item.id !== fresh?.id) throw new Error(UI.changed);
      return run(fresh);
    }, style);
  }
  function download(url, kind, suffix) {
    if (!url) throw new Error(UI.changed);
    return UI.send({ type: 'download', site: page.site, kind, url,
      filename: stem + suffix + MimiCore.mediaExtension(url, kind) });
  }
  for (const video of item.videos || []) {
    add('🎬 下载视频 ' + (video.label || '') + ' 🔊', async fresh => {
      if (page.site === 'youtube') {
        if (!fresh.videos?.some(v => v.itag === video.itag)) throw new Error(UI.changed);
        const result = await chrome.tabs.sendMessage(page.tabId, { type: 'youtube_save', id: item.id, itag: video.itag });
        return result?.ok ? '请保留视频页，进度见右下角' : result?.error || '启动失败';
      }
      const variant = fresh.videos?.find(v => v.width === video.width && v.height === video.height &&
        ((video.width && video.height) || v.label === video.label));
      if (!variant) throw new Error('画质已变化，请重新抓取');
      return download(variant.url, 'video', '_' + MimiCore.sanitizeFilename(variant.label || '视频'));
    });
  }
  const images = item.images || [];
  if (images.length > 1) {
    add('🖼 ' + UI.galleryLabel(item), fresh => {
      if (!fresh.images?.length || fresh.images.length < images.length) throw new Error(UI.changed);
      if (fresh.imageCount > fresh.images.length && !fresh.pageUrl) throw new Error(UI.imageWarning(fresh));
      if (fresh.pageUrl && UI.imageWarning(fresh)) return UI.send(UI.batchItems(page, [fresh]));
      return UI.send({ type: 'download_many', items: UI.imageFiles(page, fresh) });
    }, 'cover');
  }
  images.forEach((image, index) => {
    add('下载图片 ' + (index + 1) + ' / ' + images.length, fresh => {
      const file = UI.imageFiles(page, fresh)[index];
      // A partial gallery can be reordered as the complete list arrives.
      if (!file || new URL(file.url).pathname !== new URL(image.url).pathname) throw new Error(UI.changed);
      return UI.send({ ...file, type: 'download' });
    }, 'cover');
  });
  (item.audios || []).forEach((audio, index) => {
    add('下载' + (audio.label || '音频'), fresh => {
      const track = fresh.audios?.[index];
      return download(track?.label === audio.label ? track?.url : null, 'audio', '_audio');
    }, 'audio');
  });
  if (item.thumb && !images.length) add('🖼 下载封面', fresh => download(fresh.thumb, 'image', '_cover'), 'cover');
  return actions;
}

async function loadPage(retryCount = 0) {
  const revision = ++pageRevision;
  clearTimeout(pageTimer);
  const list = $('list');
  if (!retryCount) list.innerHTML = '<div class="empty">正在抓取当前页面…</div>';
  const page = await UI.snapshot();
  if (revision !== pageRevision) return;
  updateHeader(page);
  if (page?.site === 'youtube' && page.error) {
    list.textContent = page.error;
    return;
  }
  const item = UI.currentItem(page);
  if (!item) {
    const target = page?.activeItemId || MimiCore.extractContentId(page?.pageUrl, page?.site);
    if (retryCount < 3 && (!page?.items?.length || target)) {
      list.innerHTML = '<div class="empty">正在识别当前作品…</div>';
      pageTimer = setTimeout(() => loadPage(retryCount + 1), 1500);
      return;
    }
    list.innerHTML = UI.isProfile(page)
      ? '<div class="empty">当前没有打开的作品。<br>请点「批量下载」选择主页上的作品。</div>'
      : '<div class="empty">还没识别到当前作品。<br>等内容加载出来后点「重新抓取」试试。</div>';
    return;
  }
  const card = document.createElement('div');
  card.className = 'card';
  const { wrap, right } = UI.cardBody(item, item.title || '未命名作品');
  const warning = UI.imageWarning(item);
  if (warning) {
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = warning;
    right.appendChild(hint);
  }
  right.appendChild(mediaButtons(page, item));
  card.appendChild(wrap);
  list.replaceChildren(card);
}

$('btn-rescan').onclick = async () => {
  clearTimeout(pageTimer);
  const revision = ++pageRevision;
  $('list').innerHTML = '<div class="empty">正在重新抓取…</div>';
  try {
    const tab = await UI.activeTab();
    await chrome.tabs.sendMessage(tab.id, { type: 'rescan' });
    if (pageRevision !== revision) return;
    if (MimiCore.siteFromUrl(tab.url) === 'youtube') return loadPage();
    pageTimer = setTimeout(() => loadPage(), 1200);
  } catch (_) { if (pageRevision === revision) loadPage(); }
};

const floatToggle = $('float-toggle');
chrome.storage.local.get({ mimi_float: true }, r => { floatToggle.checked = !!r.mimi_float; });
floatToggle.onchange = () => chrome.storage.local.set({ mimi_float: floatToggle.checked });

// Only share coarse diagnostics. Paths, query strings, media URLs, titles and IDs stay private.
function diagnostics(page) {
  const stats = page?.stats || {};
  const count = n => Number.isSafeInteger(n) && n >= 0 ? n : 0;
  const site = MimiCore.siteFromUrl(page?.pageUrl) || '未知';
  const scope = UI.isProfile(page) ? '创作者主页' : MimiCore.extractContentId(page?.pageUrl, site) ? '详情页' : '其他页面';
  const ver = /^\d+(\.\d+){1,3}$/.test(page?.ver) ? page.ver : '?';
  return [
    '咪咪抓视频 v' + EXT_VER + ' · 页面脚本 v' + ver,
    site + ' · ' + scope,
    '已识别接口 ' + count(stats.api) + ' · 作品 ' + count(page?.items?.length) +
      ' · 缓存 ' + count(stats.cached) + ' · 异常 ' + count(stats.errors)
  ].join('\n');
}

async function loadBatchPage() {
  const revision = ++batchRevision;
  const page = await UI.snapshot();
  if (revision !== batchRevision) return;
  updateHeader(page);
  $('batch-stats').textContent = diagnostics(page).split('\n').pop();
  profiles.render(page);
}

UI.bindAction($('btn-diag-copy'), async () => {
  const txt = diagnostics(await UI.snapshot());
  try { await navigator.clipboard.writeText(txt); }
  catch (_) {
    const area = document.createElement('textarea');
    area.value = txt;
    document.body.appendChild(area);
    area.select();
    try {
      if (!document.execCommand('copy')) throw new Error('复制失败');
    } finally { area.remove(); }
  }
  return '已复制 ✓';
});

const paste = $('btn-batch');
let busy = false;
$('btn-clear').onclick = () => { $('urls').value = ''; };
UI.bindAction(paste, async () => {
  const urls = $('urls').value.split('\n').map(s => s.trim()).filter(Boolean);
  if (!urls.length) throw new Error('请先粘贴作品链接，每行一个');
  const invalid = urls.findIndex(raw => !/^https:\/\//i.test(raw) ||
    !['douyin', 'tiktok', 'xhs'].includes(MimiCore.siteFromUrl(raw)));
  if (invalid !== -1) throw new Error('第 ' + (invalid + 1) + ' 条链接无效，请检查');
  return UI.send({ type: 'batch', urls });
}, () => { paste.disabled = busy; });

const updateJobPage = UI.trackJob(running => {
  profiles.setBusy(running);
  busy = running;
  paste.disabled = running;
});
loadPage();
