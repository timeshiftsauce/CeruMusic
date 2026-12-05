---
name: cerumusic-plugin-dev
description: 为澜音（CeruMusic）创建、修改、调试和打包插件。适用于把自然语言需求做成 v3 音源、账号、歌单导入器、页面、播放器皮肤或播放 Hook，以及维护旧插件或从 v2 迁移到 v3。
---

# 澜音插件开发

把需求落实到插件工程和用户在澜音里的实际操作。比如“搜索自己的曲库”由 Provider 向宿主提供歌曲，“在侧栏搜索已有音源”由页面动作调用宿主搜索，两者的模板和权限都不同。

## 确定工程和模板

已有工程先看 `ceru.plugin.json`、`package.json`、锁文件和实际入口。沿用它的语言、插件 ID、工具链及输出命名。新建工程默认使用 v3、TypeScript 和独立目录。用户指定 JS、旧版桌面或已有构建方式时，按其目标选择。单文件旧插件先读清单与导出格式，再决定怎样改。

| 希望用户能做什么 | 新工程模板 | 实现时读 |
| --- | --- | --- |
| 从自己的曲库搜索、取歌词、按音质点播 | `source` | [音源、账号与导入](references/music-library.md) |
| 登录后在澜音看个人收藏、歌单或历史 | `connected-library`，扫码界面可从 `account-qrcode` 开始 | [账号连接](references/music-library.md#账号连接) |
| 在澜音的导入窗口粘贴歌单链接或文本 | `importer` | [导入歌单](references/music-library.md#导入歌单) |
| 添加侧栏、设置页、歌单按钮，复用桌面组件 | `page-extension` | [视图与动作](references/views-hooks.md#视图与动作) |
| 展示自带前端的独立页面 | `web-surface`、`vue`、`vue-tsx`、`react` 或已有静态网页的 `web-dist` | [视图与动作](references/views-hooks.md#视图与动作) |
| 在播放器中替换歌词、封面或背景 | `player-skin` | [播放器皮肤](references/views-hooks.md#播放器皮肤) |
| 改写入队位置、拦截点播或观察播放结果 | `playback-hook` | [播放 Hook 与事件](references/views-hooks.md#播放-hook-与事件) |

已有插件可以在一份清单和 Logic 中组合多种能力。按需求增加对应的注册项，复用已有模板里能工作的业务逻辑。其他模板和特殊入口见[官方工具链](https://github.com/CeruMusic/CeruMusic-Plugin-Cli/tree/v3.0.1)。

## 建立可运行的起点

需要 Node.js 22.12 或以上、npm，以及用于联调的支持 v3 的澜音桌面。在准备放置新工程的父目录运行，按任务替换目录和模板名。

```sh
npx --yes create-ceru-plugin@3.0.1 my-source --template source --lang ts
cd my-source
npm install
```

在 `source` 模板中，`src/index.ts` 提供三首本地演示歌曲。保持 `config.previewUrl` 为空时，搜索 `Morning` 应找到 `Morning Light`，页面显示的艺人为 `Ceru Demo`。只有接入自己的试听资源并确认真实点播后，才能交付要求播放的插件。接入外部服务前，先用用户提供的接口说明、脱敏响应或自有测试数据核对字段。

## 给宿主接上功能

1. **清单与入口。** 在 `ceru.plugin.json` 的 `manifest` 内写 `manifestVersion: 3`、`engines`、`entry`、`provides`、`uses` 和所需的 `ui` 声明。在文件顶层用 `entries` 把模块名映射到源码，例如 `"logic.main": "src/index.ts"`。默认配置写在顶层 `config`，会随成品分发。
2. **声明与注册。** 用 `definePlugin(ctx => { … })` 实现 Logic。宿主按清单发现 Provider、导入器、页面和动作，再按 ID 调用注册的实现。删除模板里与交付功能无关的声明、演示动作和挂载入口。已有插件更新时保留已发布的 ID 与数据键。
3. **调用与授权。** 对每个需要授权的宿主调用，查已安装 SDK 的签名。比如 `uses.permissions` 中的 `key: 'catalog-http'` 标识本项授权，`name: 'network.request'` 是能力名，调用时传 `permissionKey: 'catalog-http'`。把回调收到的 `operation` 传给支持它的 API，处理取消与撤权。仅使用本地数据的搜索可以使用空权限列表。
4. **检查目标版本。** 对不确定的方法和参数，先看工程实际使用的 `@shiqianjiang/ceru-plugin-sdk` 声明和同版本模板，再查宿主支持范围。支持 v3 的桌面可能集成不同版本的 Core。按任务查阅[宿主 API 和数据类型](https://github.com/timeshiftsauce/CeruMusic/tree/main/docs/guide/plugins/v3)。

## 验证和交付

在插件工程根目录运行以下脚本。已有项目以其 `package.json` 为准，用 `npm run` 查看脚本。Hook 模板另有 `npm test` 可直接运行离线场景。

```sh
npm run check:compat
npm run typecheck
npm run build
npm run validate
```

开发时运行 `npm run dev`，等到 `CERU_BUILD_READY`。在澜音 **设置 → 插件管理 → 管理设置 → 本地开发 → 插件开发者模式** 中选择 **添加本地 JS 文件**，加载该行给出的绝对路径。修改源码后等下一次成功构建，用相同输入重试。按任务选取[验收、排错与迁移](references/verification.md)中的步骤。

给作者实际生成的 JS 路径（模板默认 `dist/plugin.js`）、已跑命令及结果、一个能在桌面复现的输入和预期现象。若只做了静态或离线验证，写清还需在目标桌面检查的具体行为，例如“搜索成功后，点播应播放这首歌的自有试听片段”。
