/* 咪咪抓视频 · 侧栏始终绑定本窗口的活动标签 */
const $ = id => document.getElementById(id);
const UI = MimiUI;
const version = chrome.runtime.getManifest().version;
const profiles = UI.profileList({
  list: $('sp-list'), count: $('sp-count'), selectAll: $('sp-sel-all'), download: $('sp-dl'),
  previous: $('sp-prev'), next: $('sp-next'), pagination: $('sp-nav'), checkClass: 'sp-check'
});
let tabId = null;
let windowId;
let pageUrl = '';
let revision = 0;
let timer;
let activePage;

function show(page, hint) {
  updateJobPage(page);
  activePage = page;
  pageUrl = page?.pageUrl || '';
  const batch = UI.isProfile(page);
  const site = page?.siteName || '';
  $('sp-site').textContent = site && (site + (batch ? ' · 创作者主页' : ' · 单条下载'));
  const pv = page?.ver;
  const stale = pv && pv !== version;
  const foot = $('sp-ver');
  foot.style.color = stale ? '#c33' : '';
  foot.textContent = '扩展 v' + version + (pv ? ' · 页面脚本 v' + pv : '') + (stale ? ' → 请刷新页面后再试' : '');
  if (!page) hint ||= '未能读取当前页面，请刷新后重试。';
  else if (!batch) hint ||= '该页面只支持单条下载，请使用媒体上的下载图标。';
  profiles.render(page, hint);
}

// Drop old cards synchronously on a tab switch. A slower reply from the old tab
// must not replace the next tab's current page, even after a same-tab navigation.
async function reload(mode) {
  clearTimeout(timer);
  const ticket = ++revision;
  const tab = await UI.activeTab().catch(() => null);
  if (ticket !== revision) return;
  if (!tab) { tabId = null; show(null); return; }
  if (tabId !== tab.id) show(null, '正在识别当前页面…');
  tabId = tab.id;
  windowId = tab.windowId;
  const site = MimiCore.siteFromUrl(tab.url);
  if (site === 'youtube' || site === 'x' || (site === 'tiktok' && mode === 'switch')) {
    const siteName = { youtube: 'YouTube', x: 'X', tiktok: 'TikTok' }[site];
    const page = { site, siteName, tabId, pageUrl: tab.url, items: [] };
    show(page, UI.isProfile(page) ? '点击「重新抓取」读取当前主页作品。' : '');
    return;
  }
  if (mode === 'rescan' && site !== 'tiktok') {
    await chrome.tabs.sendMessage(tab.id, { type: 'rescan' }).catch(() => {});
    if (ticket !== revision) return;
    timer = setTimeout(() => reload('manual'), 1200);
    return;
  }
  const page = await UI.snapshot(tab, mode === 'rescan');
  if (ticket !== revision) return;
  if (page && tab.url && page.pageUrl !== tab.url) { show(null); return; }
  show(page, page?.error);
}

$('sp-rescan').onclick = () => reload('rescan');

chrome.tabs.onActivated.addListener(info => {
  if (windowId != null && info.windowId !== windowId) return;
  tabId = info.tabId;
  show(null, '正在切换页面…');
  reload('switch');
});
chrome.tabs.onUpdated.addListener((id, change) => {
  if (id !== tabId) return;
  if (change.status === 'loading' || (change.url && change.url !== pageUrl)) {
    revision++;
    clearTimeout(timer);
    show(null, '正在识别当前页面…');
  }
  if (change.status === 'complete' || change.url) reload('switch');
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'mimi_items' || sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
      sender.tab?.id !== tabId || !Array.isArray(message.items)) return;
  if (sender.tab.url && sender.tab.url !== message.pageUrl) return;
  if (activePage && message.pageUrl !== pageUrl && !sender.tab.url) { reload('switch'); return; }
  revision++;
  show({ ...message, tabId });
});

const updateJobPage = UI.trackJob(profiles.setBusy);
reload('open');
