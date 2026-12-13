# 咪咪抓视频 / Mimi Media Catcher

**咪咪抓视频（Mimi Media Catcher）** 是一款本地运行的 Chrome Manifest V3 媒体下载扩展，面向 X、抖音、TikTok、小红书和 YouTube 的日常视频与图文保存场景。

> 当前版本 [`v0.6.1`](CHANGELOG.md)<br>
> 项目不使用第三方解析服务，不上传浏览记录。

有问题或建议，欢迎在 X 上联系我 [@lefeiren129](https://x.com/lefeiren129)。

[English](#english)

## 主要功能

| 平台 | 单条下载 | 浮动按钮 | 多档画质 | 图文/多图 | 主页批量下载 |
| --- | --- | --- | --- | --- | --- |
| X | ✓ | ✓ | 最多三档 | — | — |
| YouTube | ✓ | ✓ | 最多三档 | — | — |
| 抖音 | ✓ | ✓ | 最多三档 | ✓ | ✓ |
| TikTok | ✓ | ✓ | 最多三档 | ✓ | ✓ |
| 小红书 | ✓ | ✓ | 最多三档 | ✓ | ✓ |

### X

- 浏览推文时识别当前视频。
- 视频上的浮动按钮可选择最多三档画质和封面。
- 扩展弹窗中也可查看和下载当前视频。
- 按推文 ID 和媒体序号精确匹配；不提供批量下载。

### YouTube

- 在普通视频或 Shorts 播放几秒，点击视频右上角的浮动按钮或 Chrome 扩展图标，选择画质或封面。视频可以暂停。
- 选择视频后，扩展在本地下载音视频轨道并合并为带声音的 MP4。进度和取消按钮在页面右下角。可以关闭弹窗，完成前保留原标签页，避免刷新。
- 优先显示实际可用的 1080p、720p、360p，缺少时显示其他可用分辨率。标注 AV1 的文件需要播放器支持 AV1。单个标签页同时处理一条，音视频源合计上限 2 GiB。
- 需要浏览器实际播放过的兼容媒体源。直播、受保护内容、缺少兼容音轨或视频源拒绝下载时无法保存。长时间浏览后识别不到，可刷新后播放几秒再试。
- 仅在用户点击后读取播放器数据。无需外部程序、Cookie 导出或第三方解析服务。Chrome 148 及以上可将文件直接交给扩展下载，旧版本或自动保存失败时请点击页面上的紫色保存按钮。

### 抖音

- 支持主页、推荐、关注、朋友、精选、个人/博主主页、作品详情和视频弹窗。
- 最多三档视频画质，并支持封面和音频下载。
- 图文作品支持逐张下载和同作品多图一键下载。
- 信息流与单条详情只提供当前作品下载；只有真正的博主主页或“我的”主页支持批量下载。

### TikTok

- 支持 For You、Following、Friends、Explore、作品详情和创作者主页。
- 支持最多三档视频画质、封面、音频和 Photo 多图作品。
- 只有真正的 `@creator` 主页开放批量下载。
- 采用按需识别：点击浮动按钮或打开扩展时才解析页面已有数据。日常浏览不会注入 MAIN 网络 Hook、定时扫描页面或监听整页 DOM 变化。
- 页面仅保留一个事件驱动的浮动按钮，不改动播放器容器和播放状态。图文也可从扩展弹窗识别下载。
- 主页批量列表读取当前已加载的作品；滚动加载更多后，点击「重新抓取」更新。链接批量解析只在用户启动任务后临时运行。

### 小红书

- 支持发现页、搜索页、笔记详情和博主主页。
- 视频笔记支持页面实际提供的最多三档画质和封面。
- 图文笔记支持单张下载和同笔记多图一键下载。
- 视频和图文的浮动按钮位于左上角，避开小红书原生图文页码。
- 只有真正的 `/user/profile/用户ID` 主页支持批量下载。

## 安装

1. 下载或克隆本仓库。
2. 在 Chrome 地址栏打开 `chrome://extensions`。
3. 开启右上角的“开发者模式”。
4. 点击“加载已解压的扩展程序”，选择仓库根目录。
5. 更新代码后，在扩展管理页点击“重新加载”，并刷新已打开的目标网页。

已安装的本地版升级时，请等手头的下载结束，再到 `chrome://extensions` 找到咪咪抓视频，点「重新加载」，最后刷新已打开的媒体页面。弹窗底部的扩展版本和页面脚本版本应都为 `0.6.1`。

## 使用

- 页面识别到可下载的媒体后，点击视频或图片上的浮动下载按钮。
- 也可点击 Chrome 工具栏中的扩展图标，查看当前页面的下载选项。
- 在支持的创作者主页中，可通过扩展弹窗或侧边栏进行批量选择。列表按 50 条分页，全选覆盖已抓到的全部页。扩展只处理当前已加载的作品，缓存最多 600 条。
- 单篇图集最多识别 200 张，单批最多 2,000 项。超出范围会提示分批。只识别到部分图片时，请核对图片总数。页面提供的地址过期时，重新抓取后再下载。
- 批量进度按 Chrome 的完成回执统计。点击「重试失败项」只会重试已明确失败的项目。待确认时可点「核对下载结果」。后台重启后会核对已提交的下载，尚未提交的部分请重新选择。

## 隐私与安全

- 不使用第三方解析服务，不上传用户的浏览记录。扩展只申请所支持站点的页面访问范围，已移除通用的 `tabs` 权限。
- 最近一次批量任务只在本机保留文件名、站点与作品标识、下载编号和结果。失败和未确认项目的重试地址仅在当前浏览器会话内暂存，下一批启动后替换。复制诊断信息时省略网址、标题和用户标识。Chrome 自身的浏览与下载历史由浏览器管理。
- 只允许从已声明平台的 HTTPS 媒体 CDN 下载，拒绝任意域名和非 HTTPS 地址。
- 浮动按钮下载必须来自用户的真实点击，页面脚本合成点击无法触发下载。
- 作品与当前页面使用 ID、路由和媒体 URL 精确匹配，避免 SPA 页面混入旧作品。

## 合规说明

本项目只用于保存你自己创作、已获授权或平台明确允许下载的内容。使用者应遵守当地法律、版权规则和相关平台服务条款。本项目不用于绕过 DRM、付费墙、访问控制或其他技术保护措施。

## 开发与测试

普通使用可直接加载源码目录。YouTube 媒体组件随扩展提供，仅在下载时加载。依赖版本和重建步骤见 `scripts/rebuild-youtube.sh`，许可见 `shared/yt-media.LICENSE.txt`。

完整运行 YouTube 媒体测试需要 `ffmpeg`（含 libx264 和 AAC 编码器）和 `ffprobe`。日常使用扩展无需安装这些工具。

```bash
node --test tests/*.test.js
node --check background.js
node --check content/inject.js
node --check content/bridge.js
node --check popup/popup.js
node --check sidepanel/sidepanel.js
jq empty manifest.json
```

### 代码结构

- `shared/` 包含平台域名校验、文件名清理、画质选择、弹窗与侧栏共享逻辑。
- `shared/youtube.js`、`content/youtube-save.js` 与 `offscreen.js` 负责 YouTube 识别、合并和临时文件释放。
- `content/inject.js`：捕获和解析页面中的媒体数据。
- `content/bridge.js`：安全校验、媒体绑定和浮动下载菜单。
- `background.js`：下载权限校验和批量任务。
- `popup/` 与 `sidepanel/`：扩展弹窗和批量下载界面。
- `tests/`：平台解析、域名安全和路由匹配回归测试。

---

## English

**Mimi Media Catcher** is a locally running Chrome Manifest V3 extension for saving videos and image posts from X, Douyin, TikTok, Xiaohongshu, and YouTube.

> Current version [`v0.6.1`](CHANGELOG.md)<br>
> No third-party parsing service is used, and browsing history is never uploaded.

For questions or feedback, contact me on X at [@lefeiren129](https://x.com/lefeiren129).

### Features

- **X:** Detects videos in posts, offers up to three available qualities plus cover download, and supports the extension popup. Batch downloading is intentionally disabled.
- **Douyin:** Supports Home, Recommended, Following, Friends, Featured, creator profiles, personal profiles, detail pages, and video modals. Video, cover, audio, single-image, multi-image, and creator-profile batch downloads are supported.
- **YouTube** supports individual videos and Shorts. Play a few seconds, then choose a resolution or thumbnail in the player menu or extension popup. The extension combines compatible tracks into an MP4 on your computer. Keep the tab open until saving finishes. You can pause playback or close the popup. Progress and cancellation appear in the bottom right.
- Available resolutions depend on the source. AV1 files require a compatible player. The combined input limit is 2 GiB per video. Live, protected, blocked and unsupported streams are excluded. On older browsers or if automatic saving fails, click the purple save button.
- **TikTok:** Supports For You, Following, Friends, Explore, detail pages, and `@creator` profiles. Video qualities, covers, audio, Photo posts, and creator-profile batch downloads are supported.
- **TikTok performance:** Media is parsed only when you click the floating control or open the extension. Normal browsing uses no MAIN-world network hooks, periodic page scans, or document-wide MutationObserver. A single event-driven floating control is displayed without modifying the player container or playback state. Profile batches use already-loaded cards; scroll and click rescan to update. Link resolution runs only during a user-started batch job.
- **Xiaohongshu:** Supports Explore, Search, note details, and creator profiles. Video qualities, covers, single images, multi-image download, and creator-profile batch download are supported. Floating controls are placed at the top-left to avoid the native carousel counter.
- Media is matched to the active post by its ID, route, and media URL to avoid stale items after single-page navigation.

### Installation

1. Download or clone this repository.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode**.
4. Select **Load unpacked** and choose the repository root directory.
5. After updating the source, reload the extension and refresh any already-open target pages.

After current downloads finish, reload the unpacked extension in `chrome://extensions`, then refresh open media tabs. The popup should show `0.6.1` for both the extension and the page script.

### Usage

- Click the floating download control on a recognized video or image.
- Alternatively, open the extension popup to view download options for the current page.
- On supported creator profile pages, use the popup or side panel to select posts across pages of 50. Select all covers the loaded list. The local catalog holds up to 600 posts.
- The extension handles up to 200 images per post and 2,000 entries per batch. Check warnings for partial galleries. Refresh a post if a media address expires.
- Completed files require confirmation from Chrome. Retry only failed entries or check pending ones in the popup. After a worker restart, the extension checks submitted downloads. Select unsubmitted entries again.

### Privacy and security

- No third-party media resolver is used and browsing history is not uploaded. The extension uses site permissions without the general `tabs` permission.
- The latest local batch record contains filenames, site and post identifiers, download IDs and statuses. Retry URLs stay in session storage only for failed or unresolved items until the next batch. Diagnostic text omits URLs, titles and account identifiers.
- Downloads are restricted to HTTPS media URLs on allowlisted platform CDN domains.
- Floating downloads require a real, trusted user click; synthetic page-script clicks are rejected.
- Active media is matched by post ID, route, and media URL to prevent stale SPA data from being downloaded.

### Responsible use

Use this project only for content you created, content you are authorized to save, or content the platform explicitly permits you to download. You are responsible for complying with applicable laws, copyright rules, and platform terms. This project is not designed to bypass DRM, paywalls, access controls, or other technical protection measures.

### Development

The extension includes the local YouTube media bundle. Rebuild it with `sh scripts/rebuild-youtube.sh` when needed. See `shared/yt-media.LICENSE.txt` for the licenses. Load the source directory directly in Chrome for development. Run the commands in the Chinese development section above to execute tests and syntax checks.

The full YouTube media test suite needs `ffmpeg` with the libx264 and AAC encoders and `ffprobe`. The extension runs without these tools.

