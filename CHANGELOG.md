# Changelog / 更新记录

## 0.6.1 — 2026-12-13

本次更新包含下方 0.6.0 中的 YouTube 和 Shorts 支持。

This update includes the YouTube and Shorts features described under 0.6.0 below.

- 当前作品按页面、可见播放器与作品标识核对。X 签名更新和乱序响应、抖音长信息流、小红书图文预加载、TikTok 待解析链接分别处理。
- 批量任务核对 Chrome 下载结果，支持失败重试、待确认核对、后台重启后中断提示，跨页选择按作品保留。每篇最多 200 张，单批最多 2,000 项，超限明确提示。
- YouTube 合并前核对音视频分片和时间覆盖，延迟保存后清理临时文件。保留按需加载。
- 移除抖音和小红书定时全页扫描、通用 tabs 权限。批量记录和诊断信息去除原始链接。

### English

- Verify the current player and post, refresh X media URLs, prioritize recent feed items, and separate gallery images from unrelated video preloads.
- Retain selections across pages, resolve TikTok links alongside direct media and check Chrome’s final download status. Failed entries support retry. Limits are explicit at 200 images per post and 2,000 entries per batch.
- Check YouTube segment integrity and packet timing before saving, and release delayed MP4 downloads.
- Remove periodic full-page scans on Douyin and Xiaohongshu, drop the general tabs permission, and omit raw links from diagnostics and persistent results.

## 0.6.0 — 本地版 / Local build

- YouTube 播放页和 Shorts 支持浮动按钮及扩展弹窗，提供单条视频的最多三档画质和封面。
- 在浏览器中合并画面和音轨，支持进度显示、取消和保存状态反馈。下载组件仅在选择画质时加载。
- 识别时核对当前标签页、文档和视频 ID，避免通过频道进入 Shorts 或连续切换时选错作品。

### English

- Download individual YouTube videos and Shorts from the player or popup with up to three resolutions and a thumbnail.
- Merge video and audio in the browser with progress, cancellation and save status. Media tools load only after a quality is selected.
- Match the active tab, document and video ID during channel navigation and Shorts transitions.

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
