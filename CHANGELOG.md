# Changelog / 更新记录

## 0.5.8 — 2026-12-09

- 修复 X 长时间浏览后较新视频可能无法识别的问题，并在重复识别时更新缓存顺序。
- 避免将屏幕外正在播放的视频或信息流中旧的详情作品误认为当前视频。
- 新增长时间浏览、缓存淘汰及详情页匹配的回归测试。

### English

- Keep recently seen X videos available during long browsing sessions and refresh their cache order.
- Avoid selecting off-screen playing videos or stale detail items as the current feed video.
- Add regression coverage for long sessions, cache eviction and detail-page matching.

## 0.5.7 — 2026-11-23

- X 视频识别兼容新版 `media_entities2`、帖子正文及作者信息，同时保留旧数据格式。
- 识别 X 网站链接卡片中的视频，信息流弹窗不再用无关视频兜底。
- 扩充 X 新旧响应和恶意媒体域名的回归测试。

### English

- Recognize X's newer media, post text and author fields while retaining support for the previous response format.
- Recognize videos embedded in website cards and avoid selecting unrelated videos in the feed popup.
- Add regression coverage for both response formats and untrusted media hosts.

## 0.5.6 — 2026-10-20

- TikTok 改为按需识别：移除自动 MAIN 注入、常驻 fetch/XHR/history Hook、周期扫描和全页 MutationObserver。
- 浮动按钮只保留一个，事件驱动更新，不改动播放器容器样式或播放状态。
- 用明确数据路径和受限的媒体组件链代替 14,000 节点递归遍历，支持当前 `webapp.updated-items` 和播放器作品 ID。
- 保留视频画质、音频、封面、图文和创作者主页批量下载；批量解析只在用户启动任务时运行。
- 按需请求合并去重，校验顶层 TikTok 页面身份；导航后丢弃旧结果，关闭菜单后不自动重新打开。
- 升级后需要刷新或重新打开 TikTok 标签页，清除旧版 Hook。

### English

- TikTok now parses media on demand, without automatic MAIN injection, permanent network/history hooks, periodic scans, or a document-wide MutationObserver.
- One event-driven floating control is used without changing the native player container or playback state.
- Explicit data paths and bounded media component inspection replace recursive application-state traversal, including support for `webapp.updated-items` and native player IDs.
- Video qualities, audio, covers, image posts, and profile batches remain available. Batch resolution runs only during a user-started job.
- Concurrent capture requests are deduplicated; top-frame identity and navigation are checked, and closed menus stay closed when results arrive.
- Reload or reopen TikTok tabs after upgrading to remove hooks left by older versions.
