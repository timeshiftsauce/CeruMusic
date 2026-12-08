---
name: audio-lyric-tuning
title: DSP音效、歌词校准与输出设备控制
description: 10段均衡器、环绕/低音/响度DSP、AutoMix无感切歌、歌词毫秒级时间轴校准、ONNX卡拉OK人声伴奏分离、A/B双输出设备与DLNA投屏规范。
icon: tuning
order: 30
alwaysActive: false
triggers:
  - 均衡器
  - 音效
  - 调音
  - 低音增强
  - 人声增强
  - 环绕声
  - 响度均衡
  - 无感过渡
  - 交叉淡化
  - 歌词慢
  - 歌词快
  - 歌词不同步
  - 歌词对不上
  - 桌面歌词
  - 罗马音
  - 卡拉OK
  - 人声分离
  - 伴奏分离
  - 输出设备
  - DLNA
  - 投屏
  - 睡眠定时
---

### 音频 DSP、倍速与实时热切音质
- **均衡器与 DSP (`audio_dsp_control`)**：实时生效于当前 WebAudio 播放链路。内置 8 套 10 段 EQ 预设（`Flat` / `Pop` / `Rock` / `Jazz` / `Classical` / `Bass Boost` / `Vocal Boost` / `Treble Boost`），支持 `customGains` 自定义 10 段增益并可选传 `savePresetName` 另存为新预设；支持 `bassBoostGain` (`-12~12` dB)、`surroundMode` (`off|small|medium|large`)、`balance` 左右声道平衡 (`-1~1`)、`loudnessMode` (`off|gentle|standard|strong`)、`seamlessAutoMix` + `automixMaxAnalyzeTime`、`pauseTransition`。
- **播放倍速与实时切音质 (`player_control`)**：`action='setRate'` 设 `0.5~2.0` 倍速；`action='switchQuality'` 不中断当前播放进度热切音质；`action='openComments'` / `'openKaraoke'` / `'openPlaybackTrace'` / `'openQueueDrawer'` 直接呼出对应浮层面板。

### 全屏歌词、桌面悬浮歌词与时间轴校准 (`lyric_adjust_control`)
- **读取状态**：传 `action='get'` 可反查桌面歌词是否开启、是否锁定、样式详情，以及全屏虚化/跳动/沉浸色/字号倍率当前值。
- **单曲时间轴校准 (`offsetMs`)**：歌词慢了传**正数**（如 `1000` 提前 1 秒），歌词快了传**负数**（如 `-1000` 延后 1 秒），重置传 `0`。
- **全屏歌词视觉**：`lyricFontSize`（自动同步 `lyricFontRate` 立即缩放）、`lyricFontWeight`、`lyricFontFamily`、`showRomanization`、`blurLyric`、`jumpLyric`、`immersiveLyricColor`、`seekLyricStagger`、`showLeftPanel`、`layoutMode` (`'cd' | 'cover'`)。
- **桌面悬浮歌词**：`desktopLyric`（开启/关闭悬浮窗）、`desktopLyricLocked`（锁定鼠标穿透/解锁）、`desktopLyricScreenAnchor`（`top-left` / `top-center` / `top-right` / `center` / `bottom-left` / `bottom-center` / `bottom-right` 直接把悬浮窗移到屏幕四角或顶部底部，或传 `desktopLyricX` / `desktopLyricY` / `desktopLyricWidth` / `desktopLyricHeight`，即使锁定状态也无需用户手拖），以及 `desktopLyricFontSize`、`desktopLyricColor`、`desktopLyricDoubleLine`、`desktopLyricShowYrc`、`desktopLyricShowTranslation`、`desktopLyricPosition`、`desktopLyricBackgroundMask`。

### 本地 AI 伴奏分离与多设备输出
- **卡拉OK分离 (`karaoke_manage` + `player_control`)**：`karaoke_manage` 管理 `spleeter-two`、`karaoke-duo`、`mdx-9703`、`spleeter-four`、`spleeter-five` 5 套本地 ONNX 模型包（`status` / `download` / `remove`）；`player_control(action='openKaraoke')` 直接展开实时伴唱面板。
- **声卡 / DLNA (`audio_device_and_dlna`)**：`list` 查看设备、`selectLocal` 切声卡/耳机、`toggleAB` 双设备盲听、`playTestSound` 播放测试音、`scanDlna` / `castDlna` / `disconnectDlna` 局域网投屏。
