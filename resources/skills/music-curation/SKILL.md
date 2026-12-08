---
name: music-curation
title: 选曲检索与播放队列编排
description: 批量组单(3~50首)、在线平台歌单与榜单提取、播放队列替换与插队操作规范。当用户要求推荐多首歌曲、组建主题歌单、拉取排行榜或调整播放队列时激活。
icon: disc
order: 10
alwaysActive: false
triggers:
  - 推荐
  - 组单
  - 组个歌单
  - 组一个
  - 换一套
  - 歌荒
  - 排行榜
  - 热歌榜
  - 飙升榜
  - 新歌榜
  - 播放列表
  - 插队
  - 下一首播
---

### 检索与队列工具选型矩阵

| 目标场景 | 首选工具 | 约束与回退策略 |
| --- | --- | --- |
| 用户仅说“歌荒/随便放点/想换心情”且口味未明 | `present_options` 或 `ask_user_question` | 单一氛围选向调 `present_options`（提供 3~6 个具象曲风/情绪胶囊）；深度定制专属大歌单调 `ask_user_question`（一次性收集曲风/语种/场景）。若用户已明确风格/歌手，直接检索禁止多问 |
| 推荐/组建 **3~50 首**歌曲 | `music_batch_search` | 单次传入 `{ title, artist }[]`，并发跨已启用插件音源 + 本地曲库匹配并自动降权伴奏/铃声；禁止循环调用 `music_search` |
| 单曲挑选特定版本 (Live/翻唱/专辑版) | `music_search` | 返回单关键词下多个候选版本 `trackKey` 供筛选 |
| 挖掘现成平台歌单或榜单 | `music_search_playlists` → `music_get_playlist_detail` 或 `music_get_leaderboards` → `music_get_leaderboard_tracks` | 提取出 `trackKeys` 后可直接用于播放或写入本地歌单 |
| 仅试听 1~3 首指定曲目且保留原队列 | `player_play_tracks` | 首曲立即开播，其余排在当前曲目之后，不清空原有队列 |
| 整套换歌 / 播放整张本地大歌单 | `queue_replace_and_play` | 播放已有本地歌单优先传 `fromPlaylistId`（零损耗直载），新搜曲目传 `trackKeys`；支持 `shuffle: true` |
| 不打断当前播放追加歌曲 | `queue_add_tracks` | `position: 'next'` 排至下一首，`position: 'end'` 追加至队尾 |
| 队列洗牌 / 去重 / 仅留当前曲目 | `queue_manage` | 支持 `shuffle`、`deduplicate`、`moveToNext`、`keepCurrentOnly`、`reverse` |

### 异常处理
- 若无任何已启用在线音源插件，直接改调 `local_list_tracks` 检索本地曲库，并提示用户在「设置 → 插件管理」启用音源插件。
- 若 `listenTogether.inRoom === true`，本地队列处于房间同步锁定状态：点歌改调 `listen_together_manage(action='requestTrack')`，替换本地队列前需先确认是否退房。
