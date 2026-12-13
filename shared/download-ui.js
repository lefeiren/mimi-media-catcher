// Shared popup and side panel behavior. Never trust a rendered index after a page update.
const MimiUI = (() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const Core = MimiCore;
  const sanitize = Core.sanitizeFilename;
  const changed = '页面或作品已变化，请重新抓取';
  const pageSize = 50;

  async function activeTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab;
  }

  async function snapshot(tab = null, rescan = false) {
    try {
      tab ||= await activeTab();
      if (tab?.id == null) return null;
      const page = await chrome.tabs.sendMessage(tab.id, { type: rescan ? 'rescan' : 'get_items' });
      if (!page?.site || (tab.url && page.pageUrl !== tab.url)) return null;
      return { ...page, tabId: tab.id };
    } catch (_) { return null; }
  }

  function isProfile(page) {
    if (!page?.pageUrl) return false;
    if (page.site === 'douyin') return Core.isDouyinProfileUrl(page.pageUrl);
    if (page.site === 'tiktok') return Core.isTikTokProfileUrl(page.pageUrl);
    if (page.site === 'xhs') return Core.isXhsProfileUrl(page.pageUrl);
    return false;
  }

  function samePage(a, b) {
    return !!a && !!b && a.tabId === b.tabId && a.site === b.site && a.pageUrl === b.pageUrl;
  }

  function currentItem(page) {
    if (!page?.items) return null;
    let options = page.items.filter(i => i.videos?.length || i.images?.length);
    const target = Core.extractContentId(page.pageUrl, page.site);
    if (target) {
      options = options.filter(i => i.id === target || (page.site === 'x' && i.tweetId === target));
    }
    if (page.activeItemId) return options.find(i => i.id === page.activeItemId) || null;
    if (target && options.length === 1) return options[0];
    // Only accept a unique media match. Never use the first result or a generic detail flag.
    if (page.playingPoster) {
      const path = src => String(src || '').split(/[?#]/)[0].replace(/![^/]*$/, '');
      const poster = path(page.playingPoster);
      const matches = options.filter(i => i.thumb && path(i.thumb) === poster);
      if (matches.length === 1) return matches[0];
    }
    return null;
  }

  function cardBody(item, title) {
    const wrap = document.createElement('div');
    const right = document.createElement('div');
    right.className = 'thumb-wrap';
    const t = document.createElement('div');
    t.className = 'title';
    t.textContent = title;
    right.appendChild(t);
    if (item.thumb && /^https:/.test(item.thumb)) {
      const img = document.createElement('img');
      img.className = 'thumb';
      img.src = item.thumb;
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.onerror = () => img.remove();
      wrap.className = 'with-thumb';
      wrap.appendChild(img);
    }
    wrap.appendChild(right);
    return { wrap, right };
  }

  function stem(page, item) {
    return sanitize(page.siteName) + '_' + sanitize(item.title);
  }

  function imageFiles(page, item) {
    return (item.images || []).map((image, index) => ({
      site: page.site, id: item.id, url: image.url, kind: 'image',
      filename: stem(page, item).slice(0, 65) + '_image_' + String(index + 1).padStart(2, '0') + Core.mediaExtension(image.url, 'image')
    }));
  }

  function imageWarning(item) {
    const n = item.images?.length || 0;
    if (!n) return '';
    if (item.imageCount > n) return '已识别 ' + n + ' / ' + item.imageCount + ' 张，等图片加载后请重新抓取。';
    if (!item.imagesComplete) return '已识别 ' + n + ' 张，图片总数待确认。';
    return '';
  }

  function galleryLabel(item) {
    return (imageWarning(item) ? '下载已识别图片' : '下载全部图片') + ' (' + item.images.length + ')';
  }

  function batchItems(page, selected) {
    const items = [];
    for (const it of selected) {
      const site = page.site;
      const video = it.videos?.[0];
      const images = it.images || [];
      // A card may have only a detail link. Keep it in the same job as direct media.
      if (it.pageUrl && (site === 'xhs' || (!video && !images.length) || imageWarning(it))) {
        items.push({ site, id: it.id, pageUrl: it.pageUrl });
        continue;
      }
      if (!video && !images.length) throw new Error('有作品尚未识别，请重新抓取');
      if (it.imageCount > images.length) throw new Error('有图集尚未加载完整，请重新抓取');
      if (video) items.push({ site, id: it.id, kind: 'video', url: video.url, filename: stem(page, it) + '.mp4' });
      items.push(...imageFiles(page, it));
    }
    return { type: 'download_many', items };
  }

  async function send(message) {
    const result = await chrome.runtime.sendMessage(message);
    if (!result?.ok) throw new Error(result?.error || '未能启动下载，请重试');
    return message.type === 'download' ? '已开始下载' : '已加入下载队列';
  }

  function bindAction(button, run, reset) {
    button.onclick = async () => {
      if (button.disabled) return;
      const label = button.textContent;
      button.disabled = true;
      button.textContent = '正在核对…';
      try { button.textContent = await run(); }
      catch (e) { button.textContent = e.message || '请刷新页面重试'; }
      setTimeout(() => {
        button.textContent = label;
        button.disabled = false;
        reset?.();
      }, 2500);
    };
  }

  function button(container, title, run, style = '') {
    const b = document.createElement('button');
    b.className = 'dl' + (style ? ' ' + style : '');
    b.textContent = title;
    bindAction(b, run);
    container.appendChild(b);
  }

  // Track the extension's single job even after a popup is closed or a worker restarts.
  // Chrome storage events replace the two independent polling loops.
  function trackJob(onBusy) {
    let current;
    let page;
    let revision = 0;
    let visible = pageSize;
    const detail = $('job-detail');
    const list = $('job-results');
    const retry = $('job-retry');
    const refresh = $('job-refresh');
    const more = $('job-more');
    function renderResults() {
      const results = current?.results || [];
      const warnings = current?.warnings || [];
      list.replaceChildren();
      more.hidden = results.length <= visible;
      if (!detail.open) return;
      for (const warning of warnings) {
        const row = document.createElement('div');
        row.className = 'job-warning';
        row.textContent = warning;
        list.appendChild(row);
      }
      for (const result of results.slice(-visible).reverse()) {
        const row = document.createElement('div');
        row.className = 'item-status';
        const status = document.createElement('span');
        status.className = result.status === '成功' ? 'ok' : 'fail';
        status.textContent = result.status;
        row.appendChild(status);
        const file = document.createElement('div');
        file.textContent = result.filename || (current.schema === 2 && result.url) || '未生成文件';
        row.appendChild(file);
        list.appendChild(row);
      }
    }
    function updateVisibility() {
      const id = page && (page.activeItemId || Core.extractContentId(page.pageUrl, page.site));
      const related = id && current?.schema === 2 && current.results?.some(r => r.url === page.site + ' / ' + id);
      $('job-panel').hidden = !current?.total || (!current.running && !isProfile(page) && !related);
    }
    function render(job) {
      if (job?.id !== current?.id) visible = pageSize;
      current = job;
      onBusy(!!job?.running);
      updateVisibility();
      if (!job?.total) return;
      const state = job.running ? '进行中' : job.pending ? '待确认' : job.done < job.total ? '已中断' : '已结束';
      const counts = job.succeeded == null ? ' · 旧版记录未核验' :
        ' · 成功 ' + job.succeeded + ' · 失败 ' + (job.failed || 0) + ' · 待确认 ' + (job.pending || 0);
      const posts = job.postCount ? job.postCount + ' 个作品 · ' : '';
      $('job-summary').textContent = posts + state + ' ' + job.done + ' / ' + job.total + counts;
      $('job-error').textContent = job.error || '';
      detail.hidden = !job.results?.length && !job.warnings?.length;
      retry.hidden = !!job.running || !(job.retryable > 0);
      refresh.hidden = !!job.running || !(job.pending > 0);
      renderResults();
    }
    async function read() {
      await chrome.runtime.sendMessage({ type: 'refresh_batch' }).catch(() => {});
      const start = revision;
      const data = await chrome.storage.local.get('mimi_batch');
      if (revision === start) render(data?.mimi_batch);
    }
    detail.ontoggle = renderResults;
    more.onclick = () => { visible += pageSize; renderResults(); };
    bindAction(retry, () => send({ type: 'retry_batch', jobId: current.id }));
    bindAction(refresh, async () => { await read(); return '已更新'; });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.mimi_batch) return;
      revision++;
      render(changes.mimi_batch.newValue);
    });
    read().catch(() => {});
    return currentPage => { page = currentPage; updateVisibility(); };
  }

  function profileList({ list, count, selectAll, download, previous, next, pagination, checkClass }) {
    let page;
    let items = [];
    let selected = new Set();
    let offset = 0;
    let busy = false;
    let submitting = false;

    function refresh() {
      const n = selected.size;
      selectAll.disabled = !items.length;
      selectAll.checked = n > 0 && n === items.length;
      selectAll.indeterminate = n > 0 && n < items.length;
      download.disabled = submitting || busy || !n;
      if (!submitting) download.textContent = n ? '下载选中 (' + n + ')' : '下载选中';
      count.textContent = items.length ? (items.length > pageSize ? (offset + 1) + '–' + Math.min(offset + pageSize, items.length) + ' / ' : '共 ') + items.length + ' 条' : '';
      pagination.hidden = items.length <= pageSize;
      previous.disabled = offset === 0;
      next.disabled = offset + pageSize >= items.length;
    }

    // Re-validate selected IDs against the active profile, including unresolved links.
    async function latest(ids) {
      const origin = page;
      const now = await snapshot();
      if (!samePage(origin, now) || !samePage(page, now) || !isProfile(now)) throw new Error(changed);
      const byId = new Map(now.items.map(item => [item.id, item]));
      const selectedItems = ids.map(id => byId.get(id));
      if (selectedItems.some(it => !it)) throw new Error(changed);
      return { page: now, items: selectedItems };
    }

    async function submit(ids) {
      const result = await latest(ids);
      return send(batchItems(result.page, result.items));
    }

    function cards() {
      list.replaceChildren();
      items.slice(offset, offset + pageSize).forEach((item, idx) => {
        const card = document.createElement('div');
        card.className = 'card';
        const head = document.createElement('div');
        head.className = 'head';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = checkClass;
        cb.checked = selected.has(item.id);
        cb.onchange = () => {
          if (cb.checked) selected.add(item.id); else selected.delete(item.id);
          refresh();
        };
        head.appendChild(cb);
        const { wrap, right } = cardBody(item, (offset + idx + 1) + '. ' + (item.title || '未命名作品'));
        head.appendChild(wrap);
        card.appendChild(head);
        const warning = imageWarning(item);
        if (warning) {
          const hint = document.createElement('div');
          hint.className = 'hint';
          hint.textContent = warning;
          right.appendChild(hint);
        }
        const actions = document.createElement('div');
        actions.className = 'btns';
        const video = item.videos?.[0];
        if (video) button(actions, '单独下载 ' + (video.label || ''), async () => {
          const result = await latest([item.id]);
          const [it] = result.items;
          if (!it.videos?.length) throw new Error(changed);
          return send({ type: 'download', site: result.page.site, kind: 'video', url: it.videos[0].url,
            filename: stem(result.page, it) + '.mp4' });
        });
        if (item.images?.length) {
          button(actions, warning && item.pageUrl ? '解析并下载图集' : galleryLabel(item), () => submit([item.id]), 'cover');
        }
        if (!video && !item.images?.length && item.pageUrl) {
          button(actions, '解析并下载作品', () => submit([item.id]));
        }
        right.appendChild(actions);
        list.appendChild(card);
      });
      refresh();
    }

    function render(nextPage, emptyMessage) {
      const previousPage = page;
      page = nextPage;
      items = isProfile(page) ? (page.items || []) : [];
      if (!samePage(previousPage, page)) {
        selected.clear();
        offset = 0;
      }
      selected = new Set(items.filter(it => selected.has(it.id)).map(it => it.id));
      offset = Math.min(offset, Math.max(0, Math.floor((items.length - 1) / pageSize) * pageSize));
      if (items.length) cards();
      else {
        list.textContent = emptyMessage || '还没识别到作品。滚动页面加载后点「重新抓取」。';
        refresh();
      }
    }

    selectAll.onchange = e => {
      selected = new Set(e.target.checked ? items.map(it => it.id) : []);
      for (const cb of document.querySelectorAll('.' + checkClass)) cb.checked = e.target.checked;
      refresh();
    };
    previous.onclick = () => { offset -= pageSize; cards(); };
    next.onclick = () => { offset += pageSize; cards(); };
    bindAction(download, () => {
      submitting = true;
      return submit([...selected]);
    }, () => { submitting = false; refresh(); });
    return { render, setBusy(value) { busy = value; refresh(); } };
  }

  return { activeTab, snapshot, currentItem, changed, samePage, isProfile, cardBody, stem, imageFiles, imageWarning,
    galleryLabel, batchItems, send, bindAction, button, trackJob, profileList };
})();
