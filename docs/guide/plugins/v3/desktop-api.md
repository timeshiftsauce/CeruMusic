---
pageClass: plugin-v3-doc
title: 调用桌面服务并处理不可用的能力
---

# 调用桌面服务并处理不可用的能力

> 面向需要调用播放器、文件或桌面功能的作者。先完成[脚手架入门](./quick-start)。预计 10 分钟；练习使用 SDK 3.0.2。

## 用一个按钮显示宿主版本

创建 `web-surface` 模板，在 `src/index.ts` 替换已有的 `hello` 注册，保留其他注册。模板清单已声明同名动作。

```ts
ctx.actions.register('hello', async () => {
  const available = await ctx.capabilities.get('app')
  if (!available.available || (available.methods && !available.methods.includes('getInfo'))) {
    return '当前桌面无法提供应用信息'
  }
  const info = await ctx.app.getInfo()
  return '澜音 ' + info.version
})
```

将 `src/view.ts` 完整替换为下段，在工程根目录运行 `npm run dev` 后添加预览。从侧栏进入模板页面，点「查看版本」，应在按钮旁看到当前桌面的版本。可将检查中的 `getInfo` 临时换成没有提供的方法名，验证不可用时的用户提示；验证后改回。

```ts
import { defineSurface } from '@shiqianjiang/ceru-plugin-sdk'

export default defineSurface(ctx => {
  const button = document.createElement('button')
  const result = document.createElement('output')
  button.textContent = '查看版本'
  button.onclick = async () => {
    button.disabled = true
    try {
      result.textContent = String(await ctx.invoke('hello', null))
    } catch (error) {
      result.textContent = String(error)
    } finally {
      button.disabled = false
    }
  }
  ctx.root.replaceChildren(button, result)
  return () => { button.onclick = null; ctx.root.replaceChildren() }
})
```

## 创建、删除歌单并增删曲目

直接调用宿主的歌单操作时，用 `ctx.app.call`，并在清单声明用户授权。下面的调用放在已注册的 Logic 动作处理器中，沿用它收到的 `operation`。三个歌单字段应来自用户当前选择的宿主歌单；`track` 是你从音乐查询得到的单曲对象，且必须属于本次授权范围。创建动作与修改已选歌单的动作可以分开注册。

```ts
const available = await ctx.app.operations.list()
const call = { permissionKey: 'library', operation }
await ctx.app.call('playlist.create', { name: '通勤清单', location: 'local' }, call) // 返回 null，不包含新歌单 ID
await ctx.app.call('playlist.addTracks', {
  playlist: { id: playlistId, name: playlistName, location: 'local' },
  tracks: [track],
}, call)
await ctx.app.call('playlist.removeTracks', {
  playlist: { id: playlistId, name: playlistName, location: 'local' },
  tracks: [track],
}, { permissionKey: 'remove', operation })
await ctx.app.call('playlist.delete', {
  playlist: { id: playlistId, name: playlistName, location: 'local' },
}, { permissionKey: 'remove', operation })
```

在 `manifest.uses.permissions` 分别声明 `library.write` 与 `library.delete`，例如：

```json
[
  { "key": "library", "name": "library.write", "reason": "创建歌单并添加所选歌曲" },
  { "key": "remove", "name": "library.delete", "reason": "按用户选择移除歌曲或删除歌单" }
]
```

`playlist.create` 的输入是名称与 `local` / `cloud` 位置，返回 `null`，不会返回新歌单 ID。实际桌面实现为空描述创建本地歌单；云端创建要求用户已登录。要把新建歌单用于下一步，先通过 `ctx.library.playlists.list({ location: 'local', permissionKey: 'read', operation })` 重新读取并找到它的宿主 ID，另行声明 `library.read` 并传入它对应的权限键。

添加和移除操作都需要宿主歌单的 `id`、当前 `name`、`location` 与曲目列表。歌曲带有标准资源引用。移除需要 `library.delete`，传入的歌曲只允许 `kind: 'track'`。上述同一权限键可用于一次用户明确发起的移除和删除动作，应用应为它们说明真实用途。歌单若已更名或不再存在，宿主会拒绝过期目标，需要重新读取后让用户选择。

若只需把已有歌曲交给宿主，请用更适合导入流程的 `ctx.library.playlists.import({ suggestedName, items, requestId, permissionKey, operation })`。宿主会让用户选择或创建目标，并负责去重。清空但保留歌单可用 `ctx.library.playlists.clearPlaylist({ target, permissionKey, operation })`。这些 `library.playlists` 接口没有修改歌单名称或描述的 API；当前直接操作的创建能力也没有提供可由插件立即取得新 ID 的返回值。

## 换成有副作用的操作

| 用户想做什么 | 首先查找的方法 | 实现与验收要点 |
| --- | --- | --- |
| 播放、暂停或拖动 | `player.getState`、`player.play`、`player.seek` | `play(track, call)` 支持传入 `undefined`（恢复播放）、`ResourceRef` 或 `ContentEntity`；播放位置使用毫秒。[跳到第十秒](./api) |
| 修改队列 | `queue.get`、`append`、`replace`、`remove`、`reorder`、`clear` | 重排沿用读取时的 revision，过期时重新读取队列；清空队列使用 `queue.clear(call)`（自动参与 `queue.clear` Hook） |
| 读取或修改收藏、历史与曲库 | `favorites.getCurrent/isLiked/contains/toggle/list`、`history.list`、`library.playlists.getTracks` | 本地曲目与在线曲目、未创建「我的喜欢」时的空状态、分页和删除都单测；用测试歌单核对目标与顺序，再验证撤销授权 |
| 让用户选择文件 | `files.pick`、`files.pickDirectory`、`files.readText` | 通过宿主返回的句柄继续操作，选择后和取消时各测试一次 |
| 创建下载任务 | `downloads.create`、`pause`、`cancel` | 使用授权曲目与测试目录，区分任务已入队、已完成及实际文件可读 |
| 管理快捷键、后台任务 | `hotkeys.register`、`tasks.schedule`、`tasks.cancel` | 避免重复注册；测试停用、重新启用后一次按键或一次任务只执行一遍 |
| 使用剪贴板、分享或房间 | `clipboard.writeText`、`sharing.create`、`rooms.join` | 操作和用户点击绑定；失败时恢复按钮，避免在后台循环重试 |
| 读取设置、设备或调用宿主 AI 服务/UI | `settings.get`、`devices.list`、`ai.getStatus/generate/chat/generateJson/askDialog/openCopilot` | 先查当前宿主可用性，再查方法权限。AI 未配置时可调 `ctx.ai.openSettings(operation)` 引导至宿主统一设置（[双向 AI 集成](./ai-agent)） |

查参数类型、必填位置和返回值时，用[方法索引](./methods)搜索上表的方法名。遇到授权错误时记录方法、权限键和状态即可；私密内容应一直保留在该次交互的业务链路内。

## 查询当前歌曲与本地/在线歌曲的喜欢状态

插件既可以读取**当前正在播放的歌曲是否已被喜欢**，也可以单首或批量查找**本地歌单歌曲、本地音乐文件或任意在线平台歌曲**是否已在「我的喜欢」歌单中。兼容旧版桌面时，先检查 `(await ctx.capabilities.get('favorites')).methods`。

### 1. 获取当前播放歌曲是否被喜欢

- **通过播放器状态读取（`player.read`）**：`const state = await ctx.player.getState(playerReadCall)` 返回的 `PlayerState` 包含 `state.liked: boolean`（无歌曲或未喜欢时为 `false`）。当用户在界面或通过插件切换当前歌曲的喜欢状态时，`ctx.events.on('player.changed', state => ...)` 会立即推送最新 `state.liked`；操作 Hook 中具备 `player.read` 权限的处理器也可直接读取 `op.state.player?.liked`。
- **通过收藏服务读取（`library.read`）**：`const current = await ctx.favorites.getCurrent(libraryReadCall)` 返回 `{ track, liked, playlistId }`。当用户尚未创建「我的喜欢」歌单时，`liked` 为 `false`、`playlistId` 为 `null`，不会抛出异常。

### 2. 查找本地或在线歌曲是否已被喜欢

声明并获准 `library.read` 后，可使用 `ctx.favorites.isLiked`（单首）或 `ctx.favorites.contains`（批量，单次最多 500 首）：

```ts
const readCall = { permissionKey: 'library-read', operation }

// 1) 直接传入歌单/本地音乐/搜索/队列返回的 ContentEntity
const playlistTracks = await ctx.library.playlists.getTracks({
  target: playlist.ref,
  ...readCall,
})
const flags = await ctx.favorites.contains(playlistTracks.items, readCall)

// 2) 传入 ResourceRef 或轻量 { source, id } / { providerId, id }（支持本地 'local' 与在线 'wy'/'tx'/'kg'/'kw'/'mg' 等）
const localLiked = await ctx.favorites.isLiked({ source: 'local', id: localSongId }, readCall)
const onlineLiked = await ctx.favorites.isLiked({ providerId: 'wy', id: '186016' }, readCall)
```

- **分页浏览、切换、增删与事件订阅**：
  - `await ctx.favorites.list(cursor, readCall)` 分页读取「我的喜欢」内的曲目（`Page<ContentEntity>`，需 `library.read`）。
  - `await ctx.favorites.toggle(target, writeCall)`（需 `library.write`）一键切换指定歌曲（传入 `undefined` 时切换**当前正在播放的歌曲**）的喜欢状态，经过 `track.like` Hook 管线后返回最新的 `liked: boolean`。
  - `await ctx.favorites.add(tracks, writeCall)`（需 `library.write`，支持传入 `ResourceRef` 或带标题/歌手元数据的 `ContentEntity`）与 `await ctx.favorites.remove(tracks, writeCall)`（需 `library.write`）。
  - `ctx.events.on('favorites.changed', ({ track, liked, playlistId }) => ...)`（需 `library.read`）实时监听收藏变更。
- **跨插件隔离边界**：公开音源曲目与本地曲目可自由查询，但带有其他插件私有账号 `connectionId` 的私有资源引用会被 `CORE` 直接拦截。

## DLNA 投屏设备

使用声明了 `devices.control` 的权限键。先通过 `(await ctx.capabilities.get('devices')).methods` 确认当前桌面支持对应方法。

- `ctx.devices.list(call)` 读取缓存的 DLNA 设备与本机音频输出。支持新接口的宿主会用 `selected` 标出当前设备。
- `await ctx.devices.refreshDlna(call)` 主动扫描局域网，等待本轮扫描结束并返回 DLNA 列表。正在投屏的设备即使暂时没有广播也会保留。
- `await ctx.devices.select(device.id, call)` 将当前曲目和播放进度交给所选设备。
- `await ctx.devices.disconnectDlna(device.id, call)` 停止指定设备上的当前投屏，恢复本机输出。设备已切换时返回 `false`。设备拒绝指令时调用会报错。

投屏时，音箱或电视从澜音电脑的临时 HTTP 地址读取原始音频。桌面处理音源请求头、本地文件和插件媒体流，支持字节范围请求。每次换歌都会生成新地址，停止投屏后地址失效。音频编码保持原样，接收器需要支持对应格式和 UPnP 跳播指令。
