---
pageClass: plugin-v3-doc
title: 用 AI 开发第一个澜音插件
description: 把澜音开发技能安装到自己的工程，让 AI 实现一个可搜索的本地曲库，再用桌面开发者模式验收。
---

# 用 AI 开发第一个澜音插件

这次做一个「晨间曲库」。你会在澜音搜索页选中它，搜「晨光」看到两首同名但艺人不同的歌，搜艺人名只得到其中一首。曲库使用本地演示数据，可以离线搜索。准备好 Node.js 22.12 或以上、npm、一个 AI 编程助手，以及支持 v3 插件的澜音桌面。首次安装工具和依赖需要联网。

## 安装和使用 Skill 的提示词 {#skill-prompts}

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

想先体验「晨间曲库」时，可以直接从下面第 1 步开始，用第 2 步的具体需求代替上面的通用提示词。已在示例工程中装好技能的读者可跳过该工程的安装命令。

## 1. 创建工程并安装技能

在准备存放插件的目录运行以下命令。已有 v3 音源工程的作者可直接进入自己的工程，从最后一行开始。

```sh
npx --yes create-ceru-plugin@3.0.2 morning-catalog --template source --lang ts
cd morning-catalog
npm install
npx skills add CeruMusic/CeruMusic-Plugin-Cli --skill cerumusic-plugin-dev --agent codex
```

前三行创建可独立构建的音源插件。最后一行从插件 CLI 仓库安装给 AI 阅读的技能，包括模板选择、Provider 契约和验收方法。使用 Claude Code 时，将最后的 `codex` 换成 `claude-code`。手动安装到 Codex 时，将 CLI 仓库完整的 `packages/cli/skills/cerumusic-plugin-dev/` 目录复制到插件工程的 `.agents/skills/` 下。[技能源码](https://github.com/CeruMusic/CeruMusic-Plugin-Cli/tree/main/packages/cli/skills/cerumusic-plugin-dev)

## 2. 让助手实现可验证的搜索

让 Codex 打开 `morning-catalog`，在新会话中粘贴下面的需求。使用支持技能的其他助手时，可用其技能选择器选中 `cerumusic-plugin-dev`，然后给出相同需求。

```text
使用 $cerumusic-plugin-dev，修改当前的 source 工程，把音源显示名设为「晨间曲库」。
加入两首都叫「晨光」的演示歌曲，ID 分别为 morning-lin 和 morning-xu，歌手分别为林舟和许遥。
支持按歌名或歌手搜索。保留两首歌各自的 ID。搜不到时返回空列表。
这版只展示元数据，标记为不可播放，只声明搜索能力，使用本地数据，不申请网络权限。
请直接改源码，运行兼容性检查、类型检查、构建和成品校验，给出 JS 路径与桌面验收步骤。
```

查看助手的改动时可以跟踪一条结果。打开 `ceru.plugin.json`，找到 `manifest.provides.providers` 中的音源名称、ID 和 `music.search@1`。到 `src/index.ts` 找到 `ctx.providers.register` 的同一个 ID，再看 `tracks.search` 返回的 `items`。每首歌应有自己的 `ref.id`、`title`、`metadata.artists`，并设置 `playable: false`。这样两首同名歌曲进入宿主后仍能区分。[音源与歌曲引用](./provider)

## 3. 在桌面验证两首同名歌曲

确认本轮 `npm run build` 成功，`npm run validate` 显示 `Valid Ceru v3 artifact`。进入插件工程运行 `npm run dev`，等到终端打印 `CERU_BUILD_READY` 和完整文件路径。保留终端，打开澜音 **设置 → 插件管理 → 管理设置 → 本地开发**，开启 **插件开发者模式**，点 **添加本地 JS 文件**，选中该路径的 `dist/plugin.js`。

在澜音搜索页选择「晨间曲库」，依次试下面三个输入。

| 输入 | 预期结果 |
| --- | --- |
| 晨光 | 两条「晨光」，歌手分别为林舟和许遥 |
| 许遥 | 一条「晨光」，歌手为许遥 |
| 不存在的曲目 | 空列表，上一轮的歌曲消失 |

如果第一项只返回一条，告诉助手「同名不同 ID 的两首歌只显示了一首，请从 Provider 返回的两条 `ref.id` 检查是否按标题去重」。如果三项都搜不到，先核对当前选中的音源和开发预览的完整路径。[预览入口截图](./quick-start) · [按现象排错](./troubleshooting)

## 4. 迭代一次再交付

在同一会话追加一句「把林舟那首的歌名改为『晚风』，保留两首歌的 ID」。保存后等新的 `CERU_BUILD_READY`。再搜「晨光」应只看见许遥，搜「晚风」应只看见林舟。这样可以确认桌面加载了本次改动。

完成后停止监听，在插件工程运行 `npm run build` 和 `npm run validate`。从开发预览移除该文件，回到普通「插件管理」添加刚生成的 JS，启用后再试上面的搜索。准备接入真实曲库时，给助手服务的请求格式、脱敏响应、分页规则和授权范围，使用你有权访问和分发的数据。[网络与分页](./network) · [构建、校验并安装](./publishing)

## 5. 把示例换成你的需求

如果你还没选插件类型，先告诉助手「我想做一个澜音插件，请先问我一个问题」。它会从用户要做的事和预期结果入手。已有具体目标时，也可以说「先解释怎么获取第二页，暂时不改工程」，或直接要求在现有 JS 工程修复某个行为。中文和英文都可以，代码中的 API 名和字段名保留原样。

| 想实现的行为 | 让助手先复现的例子 |
| --- | --- |
| 粘贴三条记录，按 ID 去重 | 在桌面单行输入框粘贴示例数据，得到两首同名但歌手不同的歌。[文本导入器](https://github.com/CeruMusic/CeruMusic-Plugin-Cli/blob/main/packages/cli/skills/cerumusic-plugin-dev/references/import.md#fixture) |
| 用 HTTP 搜索自己的曲库 | 启动示例自带的本机服务，观察请求、JSON 响应和下一页游标，再换成你的接口。[HTTP 音源](https://github.com/CeruMusic/CeruMusic-Plugin-Cli/blob/main/packages/cli/skills/cerumusic-plugin-dev/references/network.md#fixture) |
| 点击侧栏按钮更新页面 | 沿着按钮、action ID 和 view ID 找到更新文本的逻辑。[页面与动作](https://github.com/CeruMusic/CeruMusic-Plugin-Cli/blob/main/packages/cli/skills/cerumusic-plugin-dev/references/views.md#fixture) |
| 把自己的 WASM 模块嵌入插件 | 在工程的 `resources` 声明编译好的 `.wasm`，由 Logic 用 `ctx.wasm.instantiate` 加载。示例在桌面计算 22 字节的双声道 16 位 PCM 数据含几个完整帧，预期结果是 5。[WASM 可运行示例](https://github.com/CeruMusic/CeruMusic-Plugin-Cli/blob/main/packages/cli/skills/cerumusic-plugin-dev/references/wasm.md) |
| 让两个独立安装的插件共用查询接口 | 分别声明服务与依赖。让助手先用 CLI 测可用、拒权和缺少提供方，再在桌面用两个真实插件复验。[插件间服务](./services) |
| 让澜音内置 AI 助手（小酱）直接调用本插件的具名工具并加载专属 Skill | 在 `provides.aiTools` 声明 `snake_case` 工具名与 `inputSchema`，在 `provides.aiSkills` 关联 `./skills/.../SKILL.md`，由 `ctx.aiTools.register` 提供实现。[AI Agent 工具与 Skill](./ai-agent) |
| 让用户选择本地文件，或导入子插件 | 读文件要使用选择器返回的句柄。导入子插件则使用 Guest 适配器，分别测试选中和取消。[桌面服务](./desktop-api) · [Guest 适配器](./guests) |

明确要上线时，告诉助手使用哪个仓库或订阅。验收通过后，使用最终 JS 的版本和完整文件 SHA-256 制作发布件，再从用户的下载链接重新获取，校验并按普通安装流程复测。如果社区投稿还在等待审核，交付记录应给出投稿链接和待验项。[发布和下载件复验](https://github.com/CeruMusic/CeruMusic-Plugin-Cli/blob/main/packages/cli/skills/cerumusic-plugin-dev/references/release.md)

开发手机遥控器或局域网状态页时，可以让 AI 按多网卡、端口冲突和旧宿主三种情况验证访问地址。[局域网服务教程](./servers.md#在手机上打开局域网服务)
