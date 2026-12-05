# Ceru Music（澜音）

一个跨平台的音乐播放器应用，支持基于合规插件获取公开音乐信息与播放功能。

## 安装和使用澜音插件开发 Skill（可复制提示词）

先用 Codex 或 Claude Code 打开自己的插件工作目录（可以是空目录）。下面两段分别粘贴到助手对话框。安装需要 Node.js 22.12 或以上、npm 和网络连接。

**① 安装提示词**　发给当前助手，让它执行安装并检查文件。

```text
请在当前工作目录为你自己安装澜音插件开发技能 cerumusic-plugin-dev，安装范围选当前项目。
如果你是 Codex，执行下面这条命令。如果你是 Claude Code，把命令里的 --agent codex 换成 --agent claude-code 再执行。
npx --yes skills add CeruMusic/CeruMusic-Plugin-Cli --skill cerumusic-plugin-dev --agent codex -y
安装后，打开已安装的 SKILL.md，告诉我实际路径，并确认同目录下有 references/ 和 examples/。
```

**② 使用提示词**　在同一目录新开一个助手会话，粘贴下面这段。已有明确需求时，把第二行换成你的需求。

```text
使用当前项目的 cerumusic-plugin-dev 技能，带我从零做一个澜音 v3 插件。
先问我想做什么插件、用户会在澜音哪里操作，以及我希望看到什么结果。等我回答后再选模板。
跟我确定一个能在桌面验证的例子，然后实现、测试、构建并校验，给我生成的 JS 路径和试用步骤。
如果我需要上线，再按我选的渠道发布，并验证用户实际下载到的文件。
```

想先跟做一个可以搜索的本地曲库，可以复制后文的具体需求。[音源示例与桌面验收](#用-ai-开发澜音插件) · [在线安装与使用教程](https://ceru.docs.shiqianjiang.cn/guide/plugins/v3/ai-development.html#skill-prompts)

## 项目简介

Ceru Music 是基于 Electron 和 Vue 开发的跨平台桌面音乐播放器工具，**仅提供插件运行框架与播放功能**，不直接存储、提供任何音乐源文件。用户需通过自行选择、安装合规插件获取音乐相关数据，项目旨在为开发者提供桌面应用技术实践与学习案例，为用户提供合规的音乐播放工具框架。

<img src="assets/image-20251003173109619.png" alt="image-20251003173109619" style="zoom:33%;" />

![image-20251003173654569](assets/image-20251003173654569.png)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=timeshiftsauce/CeruMusic&type=Date)](https://www.star-history.com/#timeshiftsauce/CeruMusic&Date)

## 技术栈

- **Electron**：用于构建跨平台桌面应用
- **Vue 3**：前端框架，提供响应式 UI
- **TypeScript**：增强代码可维护性和类型安全
- **Pinia**：状态管理工具
- **Vite**：快速的前端构建工具
- **CeruPlugins**：音乐插件运行环境（仅提供框架，不包含默认插件）

## 项目结构

<details>
  <summary>点击查看目录结构</summary>

```ast
CeruMuisc/
    ├── .github/
    ├── scripts/
    ├── src/
    │   ├── common/
    │   │   ├── types/
    │   │   │   ├── playList.ts
    │   │   │   └── songList.ts
    │   │   ├── utils/
    │   │   │   ├── lyricUtils/
    │   │   │   │   ├── kg.js
    │   │   │   │   └── util.ts
    │   │   │   ├── common.ts
    │   │   │   ├── nodejs.ts
    │   │   │   └── renderer.ts
    │   │   └── index.ts
    │   ├── main/
    │   │   ├── events/
    │   │   │   ├── ai.ts
    │   │   │   ├── autoUpdate.ts
    │   │   │   ├── directorySettings.ts
    │   │   │   ├── musicCache.ts
    │   │   │   ├── pluginNotice.ts
    │   │   │   └── songList.ts
    │   │   ├── services/
    │   │   │   ├── music/
    │   │   │   │   ├── index.ts
    │   │   │   │   ├── net-ease-service.ts
    │   │   │   │   └── service-base.ts
    │   │   │   ├── musicCache/
    │   │   │   │   └── index.ts
    │   │   │   ├── musicSdk/
    │   │   │   │   ├── index.ts
    │   │   │   │   ├── service.ts
    │   │   │   │   └── type.ts
    │   │   │   ├── plugin/
    │   │   │   │   ├── manager/
    │   │   │   │   │   ├── CeruMusicPluginHost.ts
    │   │   │   │   │   └── converter-event-driven.ts
    │   │   │   │   ├── index.ts
    │   │   │   │   └── logger.ts
    │   │   │   ├── songList/
    │   │   │   │   ├── ManageSongList.ts
    │   │   │   │   └── PlayListSongs.ts
    │   │   │   ├── ai-service.ts
    │   │   │   └── ConfigManager.ts
    │   │   ├── utils/
    │   │   │   ├── musicSdk/
    │   │   │   │   ├── api-source-info.ts
    │   │   │   │   ├── index.js
    │   │   │   │   ├── options.js
    │   │   │   │   └── utils.js
    │   │   │   ├── array.ts
    │   │   │   ├── index.ts
    │   │   │   ├── object.ts
    │   │   │   ├── path.ts
    │   │   │   ├── request.js
    │   │   │   └── utils.ts
    │   │   ├── autoUpdate.ts
    │   │   └── index.ts
    │   ├── preload/
    │   │   ├── index.d.ts
    │   │   └── index.ts
    │   ├── renderer/
    │   │   ├── public/
    │   │   │   ├── default-cover.png
    │   │   │   ├── head.jpg
    │   │   │   ├── logo.svg
    │   │   │   └── wldss.png
    │   │   ├── src/
    │   │   │   ├── api/
    │   │   │   │   └── songList.ts
    │   │   │   ├── components/
    │   │   │   │   ├── AI/
    │   │   │   │   │   └── FloatBall.vue
    │   │   │   │   ├── ContextMenu/
    │   │   │   │   │   ├── composables.ts
    │   │   │   │   │   ├── ContextMenu.vue
    │   │   │   │   │   ├── demo.vue
    │   │   │   │   │   ├── index.ts
    │   │   │   │   │   ├── README.md
    │   │   │   │   │   ├── types.ts
    │   │   │   │   │   └── utils.ts
    │   │   │   │   ├── layout/
    │   │   │   │   │   └── HomeLayout.vue
    │   │   │   │   ├── Music/
    │   │   │   │   │   └── SongVirtualList.vue
    │   │   │   │   ├── Play/
    │   │   │   │   │   ├── AudioVisualizer.vue
    │   │   │   │   │   ├── FullPlay.vue
    │   │   │   │   │   ├── GlobalAudio.vue
    │   │   │   │   │   ├── PlaylistActions.vue
    │   │   │   │   │   ├── PlaylistDrawer.vue
    │   │   │   │   │   ├── PlayMusic.vue
    │   │   │   │   │   └── ShaderBackground.vue
    │   │   │   │   ├── Settings/
    │   │   │   │   │   ├── AIFloatBallSettings.vue
    │   │   │   │   │   ├── DirectorySettings.vue
    │   │   │   │   │   ├── MusicCache.vue
    │   │   │   │   │   ├── PlaylistSettings.vue
    │   │   │   │   │   ├── plugins.vue
    │   │   │   │   │   └── UpdateSettings.vue
    │   │   │   │   ├── PluginNoticeDialog.vue
    │   │   │   │   ├── ThemeSelector.vue
    │   │   │   │   ├── TitleBarControls.vue
    │   │   │   │   ├── UpdateExample.vue
    │   │   │   │   ├── UpdateProgress.vue
    │   │   │   │   └── Versions.vue
    │   │   │   ├── composables/
    │   │   │   │   └── useAutoUpdate.ts
    │   │   │   ├── router/
    │   │   │   │   └── index.ts
    │   │   │   ├── services/
    │   │   │   │   ├── music/
    │   │   │   │   │   ├── index.ts
    │   │   │   │   │   └── service-base.ts
    │   │   │   │   └── autoUpdateService.ts
    │   │   │   ├── store/
    │   │   │   │   ├── ControlAudio.ts
    │   │   │   │   ├── LocalUserDetail.ts
    │   │   │   │   ├── search.ts
    │   │   │   │   └── Settings.ts
    │   │   │   ├── types/
    │   │   │   │   ├── audio.ts
    │   │   │   │   ├── Sources.ts
    │   │   │   │   └── userInfo.ts
    │   │   │   ├── utils/
    │   │   │   │   ├── audio/
    │   │   │   │   │   ├── audioManager.ts
    │   │   │   │   │   ├── download.ts
    │   │   │   │   │   ├── useSmtc.ts
    │   │   │   │   │   └── volume.ts
    │   │   │   │   ├── color/
    │   │   │   │   │   ├── colorExtractor.ts
    │   │   │   │   │   └── contrastColor.ts
    │   │   │   │   └── playlist/
    │   │   │   │       ├── playlistExportImport.ts
    │   │   │   │       └── playlistManager.ts
    │   │   │   ├── views/
    │   │   │   │   ├── home/
    │   │   │   │   │   └── index.vue
    │   │   │   │   ├── music/
    │   │   │   │   │   ├── find.vue
    │   │   │   │   │   ├── list.vue
    │   │   │   │   │   ├── local.vue
    │   │   │   │   │   ├── recent.vue
    │   │   │   │   │   └── search.vue
    │   │   │   │   ├── settings/
    │   │   │   │   │   └── index.vue
    │   │   │   │   ├── welcome/
    │   │   │   │   │   └── index.vue
    │   │   │   │   └── ThemeDemo.vue
    │   │   │   ├── App.vue
    │   │   │   ├── env.d.ts
    │   │   │   └── main.ts
    │   │   ├── auto-imports.d.ts
    │   │   ├── components.d.ts
    │   │   └── index.html
    │   └── types/
    │       ├── musicCache.ts
    │       └── songList.ts
    ├── website/
    │   ├── CeruUse.html
    │   ├── design.html
    │   ├── index.html
    │   ├── pluginDev.html
    │   ├── script.js
    │   └── styles.css
    ├── electron-builder.yml
    ├── electron.vite.config.ts
    ├── eslint.config.js
    ├── LICENSE
    ├── package-lock.json
    ├── package.json
    ├── qodana.sarif.json
    ├── qodana.yaml
    ├── README.md
    ├── tsconfig.json
    ├── tsconfig.node.json
    ├── tsconfig.web.json
    └── yarn.lock
```

</details>

## 主要功能

- 提供插件加载与管理功能，支持通过合规插件获取公开音乐信息
- 支持通过插件获取歌词、专辑封面等公开元数据
- 支持虚拟滚动列表，优化大量数据渲染性能
- 本地播放列表管理（仅存储用户手动创建的列表结构，不包含音乐文件）
- **提示**：本地数据仅保存在用户设备本地，未进行云端备份，用户需自行备份以防止数据丢失
- 精美的用户界面与动画效果
- **插件生态框架**（插件需用户自行获取并确保合规性）

## 安装与使用

当前版本使用 Electron 44，提供 Windows x64、macOS 13+（Intel / Apple Silicon）和 Linux x64 构建。Linux 的数据库预编译模块要求 glibc 2.34+，例如 Ubuntu 22.04 及更新版本。不再提供 Windows 32 位安装包，也不再支持 macOS 12 及更早版本和 Linux Unity 专属集成功能。

### 推荐开发环境

- **IDE**: VS Code 或 WebStorm
- **Node.js 版本**: 22.14 及以上（CI 使用 Node 22）
- **包管理器**: **Yarn 1.22.22**
- **项目后端**: 欢迎对接[https://api.ceru.shiqianjiang.cn/api-docs](https://api.ceru.shiqianjiang.cn/api-docs)

### 项目设置

1. 安装依赖：

   ```bash
   yarn setup
   ```

   `yarn setup` 会跳过 Yarn 1 对 `better-sqlite3` 的错误 `node-gyp` 自动编译，下载 Electron 运行时，并检查 native 模块。不要直接使用普通 `yarn install`，否则 Windows 需要额外安装 Visual Studio 的 C++ 工具链。

   Electron 默认通过 npmmirror 下载，失败时自动回退到 GitHub。可通过 `ELECTRON_MIRROR` 环境变量指定其他镜像；如镜像目录不带版本号前的 `v`，同时设置 `ELECTRON_CUSTOM_DIR='{{ version }}'`。显式配置镜像时不会自动切换下载源。

2. 启动开发服务器：

   ```bash
   yarn dev
   ```

3. 构建应用：

   ```bash
   yarn build
   ```

### 平台构建指令

- Windows

  ```bash
  yarn build:win
  ```

- macOS

  ```bash
  yarn build:mac
  ```

- Linux

  ```bash
  yarn build:linux
  ```

> 提示：构建后的应用仅包含播放器框架，需用户自行配置合规插件方可获取音乐数据。

## 用 AI 开发澜音插件

`cerumusic-plugin-dev` 由插件 CLI 仓库维护。安装后，可以让助手根据需求选择官方模板，编写音源、账号、歌单导入器、侧栏页面、播放器皮肤或播放规则，并生成可在澜音中加载的 JS 文件。[查看技能源码](https://github.com/CeruMusic/CeruMusic-Plugin-Cli/tree/main/packages/cli/skills/cerumusic-plugin-dev)

### 安装到自己的插件工程

在你准备写插件的目录打开终端。以 Codex 为例，运行下面一行即可把技能和配套参考资料安装到当前工程。

```sh
npx skills add CeruMusic/CeruMusic-Plugin-Cli --skill cerumusic-plugin-dev --agent codex
```

想在自己的所有项目使用，可在命令末尾加 `--global`。使用 Claude Code 时把 `--agent codex` 换成 `--agent claude-code`。手动安装到 Codex 时，将 CLI 仓库的 `packages/cli/skills/cerumusic-plugin-dev/` 整个目录复制到自己工程的 `.agents/skills/` 下。

### 给助手一个能验收的需求

用助手打开安装技能的目录，在新会话中发送下面这段话。示例需要 Node.js 22.12 或更高版本和 npm。本地曲目示例无需账号或 API Key。

```text
使用 $cerumusic-plugin-dev，在 my-source 子目录新建一个澜音 v3 TypeScript 音源插件。
用本地演示数据，让我在澜音搜索「晨光」能看到歌名和歌手。搜不存在的词时显示空结果。
这版只做元数据搜索，无需联网或申请权限。请实际构建、校验，把生成的 JS 路径和桌面验证步骤给我。
```

已有插件可以直接描述要改的行为，例如「用这个技能改当前歌单导入器，保留顺序和两首同名但 ID 不同的歌，构建后告诉我怎样在导入窗口验证」。接入自己的服务时，给助手接口说明、脱敏样例和期望结果即可。

如果只有一个想法，可以先说「我想做一个澜音插件，请先问我从哪里打开、输入什么、希望看见什么」。如果已经明确只想了解某个 API，可以直接用中文或英文提问。需要联网的插件可以先让助手跑通随技能安装的本地 HTTP 曲库，再按自己获准使用的接口文档替换字段。[可运行的 HTTP 请求与返回示例](https://github.com/CeruMusic/CeruMusic-Plugin-Cli/blob/main/packages/cli/skills/cerumusic-plugin-dev/references/network.md#fixture)

### 在澜音里试用

1. 进入生成的插件工程（示例为 `my-source`），运行 `npm run dev`，保留终端并等到 `CERU_BUILD_READY`。
2. 在支持 v3 的澜音桌面打开 **设置 → 插件管理 → 管理设置 → 本地开发**，开启 **插件开发者模式**，点 **添加本地 JS 文件**，选择终端给出的 `dist/plugin.js`。
3. 打开搜索页，选中新音源，搜索「晨光」。再把歌名改为「晚风」，保存后等下一次构建，搜索「晚风」验证重载。分发前在插件工程运行 `npm run build`、`npm run validate`，把校验过的 JS 交给使用者。

完整教程带你从空目录创建音源、给 AI 提需求、看懂检查结果，再到桌面验收。[跟着 AI 做第一个插件](https://ceru.docs.shiqianjiang.cn/guide/plugins/v3/ai-development.html) · [v3 插件开发指南](./docs/guide/plugins/v3/index.md)

## 文档与资源

- 产品设计文档：涵盖项目架构、核心功能设计和开发规范（不含任何音乐数据源信息）。
- [插件开发文档](https://ceru.docs.shiqianjiang.cn/guide/CeruMusicPluginDev.html)：仅提供插件开发技术规范，**明确要求插件开发者需遵守数据来源平台的用户协议与版权法**，禁止开发、传播获取非公开数据的插件。

## 开源许可

本项目源代码遵循 **GNU AGPL v3.0**，仅授权用户对项目框架进行学习、修改与二次开发，不包含任何音乐数据相关授权。详情请参阅 [LICENSE](./LICENSE) 文件，使用前请务必阅读许可条款。

## 第三方组件与致谢

- 歌词组件使用自 [applemusic-like-lyrics](https://github.com/Steve-xmh/applemusic-like-lyrics) 项目，感谢 Steve-xmh 及其贡献者的出色工作。该组件遵循其上游许可（AGPL-3.0），相关使用与分发需符合其许可要求。

## 贡献指南

欢迎开发者贡献代码与反馈建议，贡献内容需符合以下要求：

1. 仅涉及播放器框架功能优化、bug 修复、文档完善，不包含任何音乐数据源相关代码。
2. 遵循 [Git 提交规范](#) 并确保代码符合项目风格指南。
3. 贡献的代码需无第三方版权纠纷，且不违反开源许可协议。

## 联系方式

如有技术问题或合作意向
可通过如下方式联系

- QQ: 2115295703
- 微信：13600973542
- 邮箱：sqj@shiqianjiang.cn

## 项目开发者

- **时迁酱**：产品总体设计与开发

  <img src="assets/head.jpg" alt="head.jpg (940×940)" style="zoom:15%;" />

- **无聊的霜霜**：首页设计&Ai助手

  <img src="assets/image-20250827181604432.png" alt="image-20250827181604432" style="zoom:25%;" />

- **lemon**：修复部分bug&新增部分功能（简称：打杂）

  <img src="assets/image-20260102767362357.jpg" alt="image-20260102767362357" style="zoom:25%;" />

**Tips**: 排名不分先后

# 法律声明与免责条款

**重要提示：使用本项目前，请务必仔细阅读本条款，使用本项目即视为你已充分理解并同意本条款全部内容。**

### 一、定义约定

- “GNU AGPL v3.0”：指 Ceru Music（澜音）桌面播放器框架及源代码，不包含任何第三方插件或音乐数据。
- “**用户**”：指下载、安装、使用本项目的个人或组织。
- “**合规插件**”：指符合数据来源平台用户协议、不侵犯第三方版权、不获取非公开数据的插件。
- “**版权内容**”：指包括但不限于音乐文件、歌词、专辑封面、艺人信息等受著作权法保护的内容。

### 二、数据与内容责任

1. 本项目**不直接获取、存储、传输任何音乐数据或版权内容**，仅提供插件运行框架。用户通过插件获取的所有数据，其合法性、准确性由插件提供者及用户**自行负责**，本项目不承担任何责任。
2. 若用户使用的插件存在获取非公开数据、侵犯第三方版权等违规行为，相关法律责任由用户及插件提供者承担，与本项目无关。
3. 本项目使用的字体、图片等素材，均来自开源社区或已获得合法授权，若存在侵权请联系项目维护者立即移除，本项目将积极配合处理。

### 三、版权合规要求

1. 用户承诺：使用本项目时，仅通过合规插件获取音乐相关信息，且获取、使用版权内容的行为符合**《中华人民共和国著作权法》**及相关法律法规，不侵犯**任何第三方**合法权益。
2. 用户需知晓：任何未经授权下载、传播、使用受版权保护的音乐文件的行为，均可能构成侵权，需自行承担法律后果。
3. 本项目倡导 “尊重版权、支持正版”，提醒用户通过官方音乐平台获取授权音乐服务。

### 四、免责声明

1. 因用户使用非合规插件、违反法律法规或第三方协议导致的任何法律责任（包括但不限于侵权赔偿、行政处罚），均由用户自行承担，本项目不承担任何直接、间接、连带或衍生责任。
2. 因本项目框架本身的 **bug** 导致的用户设备故障、数据丢失，本项目仅承担在合理范围内的技术修复责任，不承担由此产生的间接损失（如商誉损失、业务中断损失等）。
3. 本项目为开源学习项目，不提供商业服务，对用户使用本项目的效果不做任何明示或暗示的保证。

### 五、使用限制

1. 本项目仅允许用于**非商业、纯技术学习目的**，禁止用于任何商业运营、盈利活动，禁止修改后用于侵犯第三方权益的场景。
2. 禁止在违反当地法律法规、本声明或第三方协议的前提下使用本项目，若用户所在地区禁止此类工具的使用，应立即停止使用。
3. 禁止将本项目源代码或构建后的应用，与违规插件捆绑传播，禁止利用本项目从事任何违法违规活动。

### 六、其他

1. 本声明的效力、解释及适用，均适用中华人民共和国法律（不含港澳台地区法律）。
2. 若用户与本项目维护者就本声明产生争议，应首先通过友好协商解决；协商不成的，任何一方均有权向本项目维护者所在地有管辖权的人民法院提起诉讼。

## 赞助

感谢**伤心的云**提供的16h-16g长期支持

> 伤心的云 服务器 低至1元/月 1000mbps 超高带宽
>
> 16h-16g 38.99元/月 独立ip
>
> [点击前往查看](https://sadidc.com/aff/VQAXGBZT)

若您认可本项目的技术价值，欢迎通过以下方式支持开发者（仅用于项目技术维护与迭代）：
<img src="assets/image-20250827175356006.png" alt="赞助方式1" style="zoom:33%;" /><img src="assets/image-20250827175547444.png" alt="赞助方式2" style="zoom: 33%;" />
