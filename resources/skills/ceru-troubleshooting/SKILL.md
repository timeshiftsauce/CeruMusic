---
name: ceru-troubleshooting
title: 澜音软件配置、插件排障与快捷键参考
description: 插件与洛雪(LX)脚本安装流程、搜不到歌/播放报错排障、全局快捷键表、下载命名变量、网络代理与TLS证书、旧版数据快照修复参考。当用户询问软件用法、快捷键或遇到异常报错时激活。
icon: book
order: 40
alwaysActive: false
triggers:
  - 怎么装插件
  - 音源插件
  - 洛雪
  - 插件市场
  - 搜不到歌
  - 播放失败
  - 播不了
  - 自动换源
  - 播放链路
  - 来源链路
  - 没声音
  - 无声
  - 卡住
  - 插件日志
  - 软件日志
  - 运行日志
  - 报错日志
  - 看下日志
  - 分析日志
  - 高清封面
  - SMTC
  - 快捷键
  - 命名模板
  - 代理设置
  - 证书报错
  - 全局背景
  - 迷你模式
  - 数据丢失
  - 检查并修复
  - 怎么使用
  - 版本
  - 检查更新
  - 软件更新
  - 更新插件
---

### 1. 插件体系、插件更新、默认音质与自动换源规范
- **原生 v2 / v3 插件安装与更新**：可通过 `plugin_market_browse(refresh=true)` 查询市场目录、对比已安装插件版本并对市场节点测速；**更新已安装插件**优先调用 `plugin_market_update`（自动测速全部市场节点，并在对话流弹出卡片让用户勾选待更插件、选择「静默快捷更新 vs 全量重装更新」与最快测速节点）；首次新装指定市场插件用 `plugin_market_install`；安装后可用 `plugin_set_enabled` 启用或停用。
- **洛雪 (LX) 音源脚本**：澜音主进程不直接加载裸 LX 脚本。标准步骤：① 在插件市场安装并启用 **LX 兼容环境插件**；② 用 `plugin_open_page` 打开该兼容插件的管理页面导入洛雪 `.js` 脚本或订阅链接。
- **默认音质与自动换源 (`music_source_and_fallback_config`)**：可直接读取或设置各音源默认播放音质（支持 `applyToAllSources=true` 统一应用到所有已启用插件音源）及播放失败「自动换源」全套策略（跨插件、跨平台、音质逐档降级、失败自动下一首）。

### 2. 系统设置、快捷键与代理直控工具映射
- **全量设置读取与修改 (`app_get_settings` / `app_update_settings`)**：直接开关 `smtcHiresCover`（系统媒体控件高清封面）、`routePreloadEnabled`（页面预加载）、`closeToTray`（关闭到托盘）、`topBarStyle`（`windows` / `traffic-light` 红绿灯标题栏）、`globalBackground`（全局自定义图片/视频背景、透明度、模糊度与侧栏毛玻璃）、`backgroundRenderer`（`pixi` / `mesh` / `isolation` / `titanium` 钛金属流沙）、`tagWriteOptions`（下载标签与外置歌词格式）。
- **澜音版本读取与客户端测速更新 (`app_version_and_update`)**：读取当前软件版本号与环境信息传 `action='version'`；仅检查是否有新版传 `action='check'`；执行软件更新传 `action='update'`（与软件内置逻辑完全一致：并发探测直连与全部代理镜像延迟 `ms`，并在对话卡片向用户提问选择「静默差分更新 vs 全量安装包更新」与测速线路，下载就绪后同样先提问确认再重启安装）。
- **窗口与系统动作 (`app_window_control` / `app_navigate`)**：展开/收起软件内全屏沉浸歌词页用 `app_navigate(target='full-player')` 或 `app_window_control(action='fullPlayOpen'|'fullPlayClose')`；切换系统无边框全屏用 `windowFullscreen`；进入迷你模式用 `miniModeOn`；防息屏用 `preventDisplaySleepOn`；打开日志目录用 `openLogsDir`。
- **全局快捷键 (`hotkey_manage`)**：支持 `get` 读取绑定与冲突状态、`setEnabled` 总开关、`setBinding` 修改热键、`clearBinding` 清空冲突项、`resetDefault` 恢复默认。
- **网络代理与证书 (`network_proxy_manage`)**：支持直接切换 `direct`（直连）/`system`（系统代理）/`custom`（HTTP/SOCKS5）、`test` 测速连通性，以及 `setTrustSystemCa` 切换信任系统根证书。
- **存储、缓存策略与本地标签 (`storage_cache_inspect` / `local_music_manage`)**：可调整缓存最大容量 GB 与最高缓存音质、打开缓存/下载文件夹、管理本地音乐扫描目录、批量在线匹配本地歌曲封面歌词及读写 ID3 标签。

### 3. 默认全局快捷键
| 功能 | Windows / Linux | macOS |
| --- | --- | --- |
| 呼出 / 收起智能体面板 | `Ctrl + J` | `Cmd + J` |
| 播放 / 暂停 | `Ctrl + Alt + P` | `Cmd + Option + P` |
| 上一首 / 下一首 | `Ctrl + Alt + Left / Right` | `Cmd + Option + Left / Right` |
| 快退 / 快进 | `Ctrl + Alt + J / L` | `Cmd + Option + J / L` |
| 音量减 / 加 | `Ctrl + Alt + Down / Up` | `Cmd + Option + Down / Up` |
| 桌面歌词开关 | `Ctrl + Alt + D` | `Cmd + Option + D` |
| 喜欢 / 取消喜欢当前曲目 | `Ctrl + Alt + K` | `Cmd + Option + K` |
| 列表循环 / 随机 / 单曲循环 | `Ctrl + Alt + 4 / 5 / 6` | `Cmd + Option + 4 / 5 / 6` |

### 4. 播放全链路诊断、插件日志与软件日志排障规范
当用户反馈播放异常、插件失灵、软件报错或让你帮忙看日志时，**先取证再下结论**，严禁盲猜：
1. **播放失败 / 没声音 / 自动换源不对 / 切歌卡住 (`player_inspect_pipeline`)**：
   - 第一时间调用 `player_inspect_pipeline` 读取端到端链路快照：
     - **解析与换源层 (`resolutionPipeline.latestTrace`)**：看每一步耗时、报错原因（如插件接口 403/超时、受限跳过、跨平台换源到了哪家插件与哪档音质）。若用户想在界面上直观查看，可顺手调用 `player_control(action='openPlaybackTrace')` 打开来源链路弹窗。
     - **流加载与缓存层 (`streamAndElement` + `localCache`)**：核对 `domAudio.mediaError`（如 `MEDIA_ERR_SRC_NOT_SUPPORTED` 多为鉴权链接过期或格式不支持、`MEDIA_ERR_NETWORK` 多为代理/网络阻断）、`readyState` / `networkState` 以及是否命中本地缓存。
     - **音频管线与输出路由层 (`audioRoutingAndDsp`)**：排查「进度条在走却没声音」高频根因——`domAudio.muted` 或音量为 0、`webAudio.contextState === 'suspended'`（声卡上下文挂起）、`crossfadeGain` 异常偏低、意外连着 `dlna.active` 投屏到了电视/音箱，或 `outputDevice` 选到了已拔出的耳机/显示器。
2. **音源搜不到歌 / 插件报错 / 插件启用后失效 (`plugin_get_logs`)**：
   - 调用 `plugin_get_logs`（不知道具体哪个插件出问题时直接不传 `pluginIdOrName` 全局巡检所有插件的 `broken`、`blocked`、`loadError` 与 `warn`/`error` 日志；定位到目标插件后再传 `pluginIdOrName` + `level='all'` 细看上下文）。
   - 根据日志根因给出精准处置：接口鉴权/版本过期 → 调用 `plugin_market_update` 测速热更插件；触发限流熔断停止运行 → 检查 `plugin_list_installed` 并按需重开；代理/TLS 证书拦截 (`ECONNRESET` / `CERT_`) → 用 `network_proxy_manage` 切 `direct` 直连或开关 `setTrustSystemCa`。
3. **客户端全局异常 / 更新失败 / 主进程或 IPC 报错 (`app_get_logs`)**：
   - 调用 `app_get_logs(level='warn')` 或指定 `scope`（如 `'plugin'`、`'update'`、`'ipc'`、`'renderer'`、`'process'`）与 `keyword` 提取软件运行日志分析根因；若需用户导出原始日志文件反馈开发者，可再调用 `app_window_control(action='openLogsDir')` 打开日志文件夹。
4. **歌单或历史数据异常丢失**：引导前往「设置 → 下载与存储 → 旧版音乐数据 → 检查并修复」通过内置自动快照回滚恢复。
