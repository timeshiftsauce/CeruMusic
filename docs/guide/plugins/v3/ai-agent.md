---
pageClass: plugin-v3-doc
title: 双向 AI 集成：具名工具、Skill 与调用宿主 AI 服务
description: 使用 provides.aiTools / provides.aiSkills 向宿主 AI 暴露插件能力，或通过 ctx.ai.* 直接调用宿主封装好的 AI API 与流式弹窗/Copilot UI。
---

# 双向 AI 集成：具名工具、Skill 与调用宿主 AI 服务

> **适用读者**　希望让澜音内置 AI 助手（小酱）精准调用插件能力，或在插件内直接复用宿主 AI 模型 API 与原生流式交互 UI 的作者。**前置条件**　CLI / SDK / Core `3.2.0` 及以上。预计 12 分钟。

在早期兼容模式下，宿主只能把 `provides.actions` 映射为 `plugin_action__<plugin>__<action>` 这类泛化工具名，且入参只有一个无类型的 `input` 对象，大模型难以获知字段结构与调用时机。

从 v3.1 起，插件可以通过两项原生契约把自己的一等能力直接交给宿主 AI Agent：

1. **具名强类型工具 (`manifest.provides.aiTools` + `ctx.aiTools.register`)**：由插件作者显式指定语义清晰的 `snake_case` 工具函数名（如 `netease_daily_recommend`）、JSON Schema 参数约束、风险等级（`read` / `mutate` / `destructive`）与默认确认策略。
2. **插件专属技能 (`manifest.provides.aiSkills`)**：随插件打包一份 `SKILL.md`（或内联 `instructions`），在插件启用期间自动注入澜音 AI 助手的「插件扩展技能」目录，教会 AI 何时激活该技能、如何组合你的具名工具与宿主搜歌/播放能力。

## `CORE` 生产执行边界保障

`PluginCore` 在宿主与插件沙箱之间承担强健壮性防护：

- **构建期与加载期静态校验 (`ceru-plugin-issuer`)**：严格校验工具名格式、唯一性、`inputSchema` 嵌套深度（`<= 8`）与字段上限（总属性 `<= 128`）、`action` 引用存在性、`skill.tools` 交叉引用以及 `SKILL.md` 资源体积（`<= 64 KiB`）。为杜绝恶意或错误正则导致灾难性回溯（ReDoS），`inputSchema` 禁止声明 `pattern` 与外部 `$ref`。
- **运行期入参净化与默认值补齐 (`PluginCore.invokeAiTool`)**：调用进入插件代码前，`PluginCore` 会拦截 `__proto__`、`prototype`、`constructor` 等危险键，按 `inputSchema` 校验必填项、类型、枚举和边界，并自动为省略的可选字段填入 `default` 值（入参上限 `128 KiB`）。
- **超时竞速与输出封顶**：严格绑定 `OperationContext.deadlineAt` 与 `AbortSignal`，超时或用户取消对话时立即中断等待；工具返回值经安全 JSON 克隆并限制在 `512 KiB` 以内；插件停用或卸载时，`dispose()` 会立刻卸载全部工具与技能。
- **内置工具防覆盖保护**：插件工具永远无法覆盖澜音内置工具名（如 `player_control`、`music_search`）。若与内置工具或更早启用的插件工具重名，宿主会自动添加 `<pluginSlug>__<toolName>` 命名空间前缀，并同步更新该插件 `aiSkills` 中的关联工具名。

## 字段对照表

### `manifest.provides.aiTools[]`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | 插件内部工具 ID（如 `mood.recommend`），传给 `ctx.aiTools.register(id, handler)`。 |
| `name` | `string` | 是 | 暴露给 AI Agent 的显式工具名，必须满足 `^[a-z][a-z0-9_]{1,63}$` 且不含双下划线 `__`。 |
| `title` | `string` | 是 | 简短中文标题（1～120 字），展示在聊天工具调用卡片与「工具权限」面板。 |
| `description` | `string` | 是 | 给大模型阅读的工具说明：功能用途、参数含义与适用时机（1～2048 字）。 |
| `inputSchema` | `AIToolInputSchema` | 可省略 | 根节点为 `type: "object"` 的受限 JSON Schema；省略时默认不接受额外参数。 |
| `action` | `string` | 可省略 | 可绑定本插件已声明的 `provides.actions[].id`，无需重复编写 `ctx.aiTools.register`。 |
| `risk` | `'read' \| 'mutate' \| 'destructive'` | 可省略 | 默认 `'mutate'`。设为 `'destructive'` 时宿主强制启用对话卡片二次确认。 |
| `confirmation` | `'auto' \| 'confirm'` | 可省略 | 默认审批策略；用户仍可在「小酱助手 → 工具权限」中自行覆盖。 |
| `examples` | `string[]` | 可省略 | 最多 8 条自然语言触发示例。 |

### `manifest.provides.aiSkills[]`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | 插件内唯一的技能 ID（宿主侧完整 ID 为 `plugin:<manifest.id>:<skill.id>`）。 |
| `name` | `string` | 是 | 技能名称（展示在「习惯与技能 → 插件扩展技能」）。 |
| `description` | `string` | 是 | 简明触发摘要，告诉 AI 何时应按需调用 `skill_activate` 加载此技能。 |
| `resource` | `string` | 二选一 | 指向打包的 Markdown 文本资源 ID；在 `ceru.plugin.json` 中可直接写相对路径如 `"./skills/mood-dj/SKILL.md"`，CLI 会自动将其作为 `text` 资源编入产物。 |
| `instructions` | `string` | 二选一 | 内联 Markdown 指令正文（1～32768 字），适合简短规范；不可与 `resource` 同时声明。 |
| `triggers` | `string[]` | 可省略 | 最多 24 个触发关键词，命中用户消息时自动将技能正文注入当轮上下文。 |
| `examples` | `string[]` | 可省略 | 最多 8 条示例提问；首条会在技能面板展示「试试」一键体验按钮。 |
| `tools` | `string[]` | 可省略 | 关联的本插件 `aiTools`（可填 `id` 或 `name`，构建期自动校验是否存在）。 |
| `alwaysActive` | `boolean` | 可省略 | 默认 `false`（推荐按 `triggers` 或按需激活）；仅在正文不超过 4000 字时生效。 |

## 完整实战：编写带具名工具与 `SKILL.md` 的插件

### 1. 在 `ceru.plugin.json` 中声明工具与技能

```json
{
  "manifest": {
    "manifestVersion": 3,
    "id": "example.radio-assistant",
    "name": "私人电台智能扩展",
    "version": "1.0.0",
    "engines": {
      "hostApi": "^3.2.0",
      "logicRuntime": "ceru-js@1"
    },
    "entry": {
      "logic": {
        "module": "./src/index.ts"
      }
    },
    "provides": {
      "aiTools": [
        {
          "id": "mood.recommend",
          "name": "radio_recommend_by_mood",
          "title": "按心情抽取私人电台曲目",
          "description": "根据情绪标签与曲目数量，从私人电台曲库返回精选曲目单与推荐语。",
          "risk": "read",
          "confirmation": "auto",
          "examples": [
            "用私人电台帮我抽 3 首适合深夜专注的曲子"
          ],
          "inputSchema": {
            "type": "object",
            "properties": {
              "mood": {
                "type": "string",
                "enum": ["focus", "relax", "energetic"],
                "description": "目标情绪标签：focus(专注)、relax(松弛)、energetic(元气)"
              },
              "limit": {
                "type": "integer",
                "minimum": 1,
                "maximum": 10,
                "default": 3,
                "description": "返回曲目数量，默认 3 首"
              }
            },
            "required": ["mood"],
            "additionalProperties": false
          }
        }
      ],
      "aiSkills": [
        {
          "id": "mood-dj",
          "name": "私人电台情绪选曲指南",
          "description": "当用户提到私人电台或按专注/松弛/元气心情抽歌时激活此选曲流程。",
          "resource": "./skills/mood-dj/SKILL.md",
          "triggers": ["私人电台", "心情抽歌", "电台选曲"],
          "examples": ["让私人电台按深夜专注心情给我抽 3 首歌"],
          "tools": ["radio_recommend_by_mood"]
        }
      ]
    }
  }
}
```

### 2. 编写 `skills/mood-dj/SKILL.md`

如果文件头部带有 YAML Frontmatter，`PluginCore.readAiSkills()` 会在加载时自动剥离头部元数据，只将干净的正文注入提示词：

```markdown
---
name: 私人电台情绪选曲指南
description: 指导 AI 助手调用私人电台具名工具完成选曲
---

1. 将用户描述的听歌心境映射为 `mood` 枚举（`focus`、`relax` 或 `energetic`）。
2. 直接调用 `radio_recommend_by_mood` 获取推荐曲目列表；用户未指定数量时可省略 `limit`（由 CORE 自动补默认值 `3`）。
3. 若用户希望立即播放返回的公开曲目，可继续配合宿主搜歌与播放工具衔接点播。
```

### 3. 在 `src/index.ts` 中注册具名工具处理器

```ts
import { definePlugin } from '@shiqianjiang/ceru-plugin-sdk'

interface MoodRecommendInput {
  mood: 'focus' | 'relax' | 'energetic'
  limit: number
}

export default definePlugin((ctx) => {
  ctx.aiTools.register<MoodRecommendInput>('mood.recommend', async (input, operation) => {
    operation.signal.throwIfAborted()

    const catalog = {
      focus: ['Rainy Study Desk', 'Midnight Tape Loop', 'Quiet Library'],
      relax: ['Warm Sunset Breeze', 'Coastline Cafe', 'Soft Vinyl'],
      energetic: ['Morning Sprint', 'Neon Arcade', 'Skyline Drive']
    }[input.mood]

    return {
      mood: input.mood,
      tracks: catalog.slice(0, input.limit).map((title, index) => ({
        id: `${input.mood}-${index + 1}`,
        title
      }))
    }
  })
})
```

::: tip 复用已有 `provides.actions`
如果某个能力同时给插件自己的 Vue 页面按钮（`useAction('daily.sync')`）和 AI Agent 调用，只需在 `provides.aiTools` 中加上 `"action": "daily.sync"` 与 `inputSchema`，即可直接复用 `ctx.actions.register('daily.sync', ...)`，同时享受 `PluginCore` 的入参 Schema 校验与具名暴露，且宿主不会重复生成旧版 `plugin_action__*` 工具。
:::

## 构建与桌面验收

1. 在工程根目录运行 `npm run typecheck && npm run build && npm run validate`，确认清单、Schema 与 `SKILL.md` 资源全部通过校验。
2. 在澜音 **设置 → 插件管理 → 管理设置 → 插件开发者模式** 加载 `dist/plugin.js` 并保持启用。
3. 打开右上角 **小酱助手**：
   - 切到 **工具权限 → 插件扩展**，可看到 `私人电台智能扩展 · 按心情抽取私人电台曲目` 及蓝色工具名标签 `radio_recommend_by_mood`。
   - 切到 **习惯与技能**，在 **插件扩展技能** 分组下可看到 `私人电台情绪选曲指南`、关联工具标签 `radio_recommend_by_mood`、**试试** 按钮与独立启停开关。
4. 点击 **试试** 发送示例指令，随后在 **插件管理 → 日志** 中可观察到 `CALL ai:mood.recommend` 的完整耗时记录；停用插件后，上述工具与技能会立即从 AI 助手列表中移除。

---

## 反向调用：在插件中复用宿主 AI API、整套 UI 与独立交互部件 (`ctx.ai.*`)

当插件自身需要借助大模型完成定制化业务（如歌词双语赏析、混乱歌单智能打标、曲目元数据提取、结构化提问收集偏好、一键唤起小酱执行复合工作流）时，**完全无需在插件内打包 OpenAI/DeepSeek SDK、无需让用户重复配置 API Key，也无需从零手写输入框、追问卡片或流式 Markdown 弹窗**。

你可以自由选择三个颗粒度的能力：
1. **状态与 AI 类型探知（免授权弹窗）**：`ctx.ai.getStatus()` 与 `ctx.events.on('ai.changed', ...)`，精确获知用户是否开启 AI、是否未填 Key / Base URL、当前使用何种协议与计费形态。
2. **独立交互部件（Logic 弹窗部件 + Vue `useHostComponents()` 组件部件）**：只复用提问框、单选/多选追问卡片、快捷选项胶囊、AI 状态横幅或 Markdown 回复卡片，其余流程由插件自由编排。
3. **纯封装 API 与整套 AI UI（需声明 `ai.use`）**：`generate`、`chat`、`generateJson`、`askDialog`（完整流式助手弹窗）与 `openCopilot`（小酱侧栏 / Studio）。

```json
{
  "uses": {
    "permissions": [
      { "key": "ai", "name": "ai.use", "reason": "调用澜音内置 AI 服务提取歌曲标签并生成赏析导读" }
    ]
  }
}
```

::: warning 费用消耗提示与敏感信息强隔离
- **宿主明确费用预警**：当插件请求 `ai.use` 权限时，澜音授权弹窗与「设置 → 插件权限管理」都会向用户醒目提示：**允许后插件可发起大模型请求并消耗用户配置的 Token / API 额度，可能产生第三方服务商计费，请甄别插件来源**。
- **敏感信息零暴露（Host + CORE 双重拦截）**：插件**永远无法获取**用户的 `apiKey`、私有 `baseURL`、多服务商存档 `profiles`、用户私人长期记忆 `customInstructions`、小酱聊天历史 `messages` 或内部 `sessionId`。当上游接口报错（如 401/404/网关连接失败）时，宿主与 `CORE` 会自动脱敏所有 URL、查询参数密钥、Bearer 头与本地路径。
:::

### 1. 宿主 AI 就绪诊断与类型探知 (`HostAiStatus`)

调用 `await ctx.ai.getStatus()` **无需触发 `ai.use` 权限弹窗**（仍兼容旧版传入 `call` 的写法），并可通过 `ctx.events.on('ai.changed', status => ...)` 实时响应用户在设置页开关 AI 或切换服务商：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `configured` | `boolean` | 仅当宿主已开启 AI 且密钥/地址/模型全部就绪（`state === 'ready'`）时为 `true`。 |
| `enabled` | `boolean` | 用户是否在「设置 → AI 服务」中启用了宿主 AI 总开关。 |
| `state` | `'ready' \| 'disabled' \| 'missing_api_key' \| 'missing_base_url' \| 'missing_model'` | 精确未就绪原因枚举，插件可据此区分「用户主动关闭 AI」与「尚未填写 API Key」。 |
| `reason` | `string?` | 面向界面展示的脱敏中文原因说明（如 `尚未填写 DeepSeek 的 API Key`）。 |
| `provider` / `providerLabel` | `string` | 当前服务商标识（如 `'deepseek'`、`'openai'`、`'anthropic'`、`'google'`、`'ollama'`、`'custom'`）与显示名称。 |
| `protocol` | `'deepseek' \| 'openai' \| 'anthropic' \| 'google' \| 'openai-compatible'` | 宿主底层协议族。 |
| `deployment` | `'cloud' \| 'local' \| 'custom'` | 部署形态：云端商业 API、本地推理（如 Ollama）或自定义端点。 |
| `billingMode` | `'metered_api' \| 'free_local' \| 'custom_endpoint'` | 计费特征：插件可据此在批量任务前判断当前是否为本地免计费模型（`free_local`）或云端按量计费接口（`metered_api`）。 |
| `requiresApiKey` / `hasApiKey` / `hasBaseUrl` | `boolean` | 仅返回布尔诊断位，绝不暴露真实密钥或地址字符串。 |
| `model` | `string` | 当前激活模型名称（如 `'deepseek-chat'`、`'qwen2.5:14b'`，经密钥特征脱敏校验）。 |
| `capabilities` | `{ streaming, jsonOutput, multiTurn, copilot }` | 当前宿主支持的 AI 能力特性位。 |

### 2. `ctx.ai.*` 全量方法对照表

| 类别 | 方法 | 所需权限 | 适用场景与返回结构 |
| --- | --- | --- | --- |
| 状态探知 | `ctx.ai.getStatus(call?)` | 无独立权限 | 返回完整 `HostAiStatus`（就绪状态、未配置原因与宿主 AI 类型）。 |
| 原生设置 | `ctx.ai.openSettings(operation?)` | 无独立权限 | 直接打开澜音原生 AI 服务配置页（`/settings?category=ai`）。 |
| 独立提问部件 | `ctx.ai.promptInput(request, operation?)` | 无独立权限 | 弹出宿主统一风格的 AI 提问输入框部件（支持 `suggestions` 灵感词胶囊），返回 `{ submitted, prompt }`（不直接消耗 Token，交由插件后续定制拼装 Prompt）。 |
| 独立追问部件 | `ctx.ai.askQuestions(request, operation?)` | 无独立权限 | 弹出结构化单选/多选 + 自定义补充输入问卷卡片（1～6 题），返回 `{ action: 'submit' \| 'skip' \| 'cancelled', answers }`。 |
| 独立选项部件 | `ctx.ai.pickOption(request, operation?)` | 无独立权限 | 弹出轻量选项选择器（2～12 项，支持说明副标题），返回 `{ selected, value }`。 |
| 纯封装 API | `ctx.ai.generate(request, call)` | `ai.use` | 单轮文本生成：`{ prompt, system?, temperature?, maxOutputChars?, maxOutputTokens? }` → `{ text, model? }`（兼容旧版）。 |
| 纯封装 API | `ctx.ai.chat(request, call)` | `ai.use` | 多轮无状态定制对话：`{ system?, messages: [{ role: 'user' \| 'assistant', content }], ... }` → `{ text, model }`，与用户私人小酱会话完全隔离。 |
| 纯封装 API | `ctx.ai.generateJson<T>(request, call)` | `ai.use` | 结构化 JSON 提取/生成：自动解析代码块并由宿主与 `CORE` 按 `schema`（`AIToolSchemaNode`）双重校验后返回 `{ data: T, rawText, model }`。 |
| 整套流式弹窗 | `ctx.ai.askDialog(request, call)` | `ai.use` | 调用宿主封装好的流式 Markdown AI 助手弹窗（支持停止、重试、复制、`editable: true` 微调编辑及未配置引导），返回 `{ accepted, text, model }`。 |
| 唤起小酱侧栏 | `ctx.ai.openCopilot(options, call)` | `ai.use` | 唤起宿主 Copilot 侧栏或 Studio（支持 `newSession`、`prompt` 预填或 `autoSend`），返回 `{ opened, configured, sent }`（不暴露内部 `sessionId` 或历史记录）。 |

### 3. 在插件 Vue 视图中按需拼装 AI 组件部件 (`useHostComponents()`)

如果你在 `kind: "component"` 的自定义插件页面中希望**内嵌**宿主同款 AI 交互部件（而非弹窗），可直接从 `useHostComponents()` 解构以下 5 个独立部件自由组合：

| 组件部件 | 核心 Props 与事件 | 用途 |
| --- | --- | --- |
| `AiStatusBanner` | `:status="aiStatus"`、`@configure` | 自动根据 `HostAiStatus` 展示就绪模型/计费类型徽章，或在未启用/缺 Key 时展示原因提示与「前往配置」按钮。 |
| `AiPromptInput` | `v-model`、`:suggestions`、`:loading`、`@submit`、`@stop`、`action?` | 宿主风格提问输入框，支持灵感词快捷填入、`Enter` 发送（`Shift+Enter` 换行）与生成态停止按钮。 |
| `AiQuestionCard` | `:questions`、`:allow-skip`、`@submit`、`@skip`、`action?` | 结构化单选/多选 + 自由补充文本追问卡片，适合在调用大模型前收集用户曲风/场景偏好。 |
| `AiOptionPills` | `title`、`:options`、`:selected`、`@select`、`action?` | 紧凑型胶囊选项组（如快速切换「精简摘要 / 深度乐评 / 双语对照」）。 |
| `AiMessageCard` | `:text`、`title`、`model`、`:streaming`、`error`、`@copy`、`@retry` | 内置安全 Markdown 排版（标题、列表、代码块、行内代码）、模型徽章、一键复制与错误重试的回复卡片。 |

### 代码示例：状态探知 + 独立追问部件 + 结构化 JSON API + 流式导读弹窗

```ts
ctx.actions.register('smart.review', async (input, operation) => {
  const available = await ctx.capabilities.get('ai')
  if (!available.available || !available.methods?.includes('askDialog')) {
    throw new Error('请升级澜音客户端以使用封装式 AI 助手服务')
  }

  // 1. 免权限弹窗：先探知宿主 AI 是否启用、是否缺 Key 以及当前 AI 类型
  const status = await ctx.ai.getStatus()
  if (!status.configured) {
    // status.state 可区分 'disabled' | 'missing_api_key' | 'missing_base_url' | 'missing_model'
    await ctx.ai.openSettings(operation)
    return { status: 'need-config', state: status.state, reason: status.reason }
  }

  // 2. 独立 UI 部件：先用宿主追问卡片收集用户偏好的乐评视角（不消耗任何 AI Token）
  const quiz = await ctx.ai.askQuestions(
    {
      title: '选择导读风格',
      description: `当前宿主模型：${status.providerLabel} (${status.model})`,
      questions: [
        {
          id: 'angle',
          question: '你希望侧重哪个维度？',
          options: [
            { label: '深夜电台感', value: '电台感性叙事', description: '注重情绪共鸣与听感意境' },
            { label: '编曲与乐理', value: '编曲配器解析', description: '聚焦和声走向与器乐层次' }
          ]
        }
      ]
    },
    operation
  )
  if (quiz.action === 'cancelled') return { status: 'cancelled' }
  const angle = String(quiz.answers.angle || '电台感性叙事')

  const aiCall = { permissionKey: 'ai', operation }
  const songTitle = typeof input === 'string' && input.trim() ? input.trim() : '晴天'

  // 3. 纯 API 调用：输出经 CORE Schema 校验的强类型 JSON（此时首次申请 ai.use，宿主会明确提示费用风险）
  const { data: meta } = await ctx.ai.generateJson<{ mood: string; tags: string[] }>(
    {
      system: '你是专业的音乐曲库标签编辑。',
      prompt: `为歌曲《${songTitle}》提取一个核心心境词与 3 个风格标签。`,
      schema: {
        type: 'object',
        properties: {
          mood: { type: 'string', minLength: 1, maxLength: 24 },
          tags: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 5 }
        },
        required: ['mood', 'tags'],
        additionalProperties: false
      }
    },
    aiCall
  )

  // 4. 整套封装 UI 调用：弹出宿主流式 Markdown 助手窗，支持用户在确认前微调文案
  const dialog = await ctx.ai.askDialog(
    {
      title: `AI 歌曲赏析 · 《${songTitle}》`,
      description: `视角：${angle} · 心境：${meta.mood}`,
      prompt: `请以「${angle}」视角，围绕「${meta.mood}」（${meta.tags.join('、')}）为《${songTitle}》写一段 150 字以内的走心推荐语。`,
      confirmText: '采纳推荐语',
      editable: true
    },
    aiCall
  )

  if (!dialog.accepted) return { status: 'cancelled', tags: meta.tags }
  return {
    status: 'ok',
    aiType: { provider: status.provider, deployment: status.deployment, billingMode: status.billingMode },
    mood: meta.mood,
    tags: meta.tags,
    review: dialog.text
  }
})
```
