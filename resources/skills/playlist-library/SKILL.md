---
name: playlist-library
title: 本地与云端歌单治理及社交分享
description: 本地大歌单去重/合并/排序/导出、播放队列转存、云歌单同步、外部歌单链接导入、一起听房间、网页分享链接及社区互动规范。
icon: playlist
order: 20
alwaysActive: false
triggers:
  - 去重
  - 合并歌单
  - 歌单排序
  - 存成歌单
  - 保存队列
  - 云歌单
  - 云端同步
  - 导入歌单
  - 导出歌单
  - 一起听
  - 房间口令
  - 分享链接
  - 澜音社区
  - 发到社区
  - 发帖
---

### 歌单批处理与同步规则
1. **大歌单无损治理 (`playlist_organize`)**：处理百首以上歌单时严禁分页拉出全部 `trackKeys` 再写回，直接调用底层原子操作：
   - 当前播放队列一键存为歌单：`operation='saveCurrentQueue'`（不传 `playlistId` 自动新建）。
   - 扫描并清理重复曲目：`operation='deduplicate'`（按 `source + 歌名 + 歌手` 归一化去重）。
   - 多张本地歌单合并去重：`operation='mergePlaylists'`（传 `sourcePlaylistIds`）。
   - 歌单重排 / 文件导出：`operation='sortTracks'`（`artist | title | album | source`）或 `operation='exportFile'`（`cmpl | cpl`）。
2. **歌单标识解析**：所有接受本地 `playlistId` 的工具均支持传入歌单真实 ID、本地歌单准确名称或 `"我的喜欢"`。
3. **外部导入与云端备份**：
   - 第三方平台歌单 URL/ID 导入：调 `plugin_import_playlist`（依赖已启用含 `importers` 能力的插件）。
   - 云端备份/拉取：调 `cloud_playlist_manage`（需 `account.isAuthenticated === true`；仅同步非 `local` 在线音源曲目）。

### 社交、分享与社区边界
- **一起听 (`listen_together_manage`)**：需登录。`intimate` 为双人房，`group` 为多人房（2~50 人）；`createRoom` 会自动复制含 `#6位口令#` 的邀请文案至剪贴板，回复时需向用户展示口令。
- **网页试听分享 (`share_create_link`)**：需登录。支持在线插件单曲（`kind='song'`，省略 `trackKey` 默认分享当前播放曲目）或本地歌单（`kind='playlist'`），有效期 1~7 天；纯本地磁盘音频（`source='local'`）不支持生成网页试听链接。
- **歌词解读与社区发布 (`community_publish_post`)**：撰写歌词赏析或乐评前，先调 `music_get_lyrics` 与 `music_get_comments` 获取真实词评素材，严禁凭印象编造歌词。仅在用户**明确要求发布到社区/发帖**时才调用 `community_publish_post`；若仅要求写文案，在对话输出并按需调 `clipboard_write`。
