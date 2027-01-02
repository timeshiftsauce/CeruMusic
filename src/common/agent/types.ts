import type { AgentRouteMode, AgentUsageMeta } from '@common/fish/types'

export type { AgentRouteMode, AgentUsageMeta }

export type AgentProviderId =
  | 'deepseek'
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'siliconflow'
  | 'openrouter'
  | 'ollama'
  | 'custom'

export interface AgentProviderPreset {
  id: AgentProviderId
  label: string
  description: string
  defaultBaseURL: string
  defaultModel: string
  suggestedModels: string[]
  requiresApiKey: boolean
  protocol: 'deepseek' | 'openai' | 'anthropic' | 'google' | 'openai-compatible'
}

export const AGENT_PROVIDER_PRESETS: Record<AgentProviderId, AgentProviderPreset> = {
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    description: 'DeepSeek 官方 API，工具调用稳定且性价比极高',
    defaultBaseURL: 'https://api.deepseek.com/v1',
    // 以官方 Models & Pricing 为准（https://api-docs.deepseek.com/quick_start/pricing，2026-12 核对）：
    // deepseek-chat / deepseek-reasoner 已下线。这里只是离线兜底，设置页会实时拉取 GET /models。
    defaultModel: 'deepseek-flash',
    suggestedModels: ['deepseek-flash', 'deepseek-v4-pro'],
    requiresApiKey: true,
    protocol: 'deepseek'
  },
  siliconflow: {
    id: 'siliconflow',
    label: '硅基流动 SiliconFlow',
    description: '国内高速推理聚合平台，支持 DeepSeek V4 / Qwen3 等主流模型',
    defaultBaseURL: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-V4-Pro',
    suggestedModels: [
      'deepseek-ai/DeepSeek-V4-Pro',
      'deepseek-ai/DeepSeek-V4.1-Flash',
      'Qwen/Qwen3-30B-A3B-Instruct-2507'
    ],
    requiresApiKey: true,
    protocol: 'openai-compatible'
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    description: 'OpenAI 官方接口（GPT-6.2 / GPT-6.1 / GPT-6 系列）',
    defaultBaseURL: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6.2-sol',
    suggestedModels: ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra', 'gpt-6-luna'],
    requiresApiKey: true,
    protocol: 'openai'
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Claude',
    description: 'Claude 5.5 / Fable 系列模型，擅长复杂多步 Agent 编排与深度乐评',
    defaultBaseURL: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-5-5',
    suggestedModels: [
      'claude-sonnet-5-5',
      'claude-opus-5-5',
      'claude-haiku-5-5',
      'claude-fable-5-2'
    ],
    requiresApiKey: true,
    protocol: 'anthropic'
  },
  google: {
    id: 'google',
    label: 'Google Gemini',
    description: 'Google Generative AI 接口（Gemini 4 / Gemini 3.8 系列）',
    defaultBaseURL: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-4-hydrogen',
    suggestedModels: [
      'gemini-4-hydrogen',
      'gemini-4-neon',
      'gemini-4-carbon',
      'gemini-3.8-flash'
    ],
    requiresApiKey: true,
    protocol: 'google'
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    description: '统一接入全球主流大模型路由服务',
    defaultBaseURL: 'https://openrouter.ai/api/v1',
    defaultModel: 'deepseek/deepseek-v4.1-flash',
    suggestedModels: [
      'deepseek/deepseek-v4.1-flash',
      'deepseek/deepseek-v4-pro',
      'anthropic/claude-fable-5.2',
      'google/gemini-4-neon',
      'openai/gpt-6.2-sol'
    ],
    requiresApiKey: true,
    protocol: 'openai-compatible'
  },
  ollama: {
    id: 'ollama',
    label: '本地模型 (Ollama / LM Studio)',
    description: '连接本机 OpenAI 兼容端点，无需 API Key 即可离线运行',
    defaultBaseURL: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen3:14b',
    suggestedModels: ['qwen3:14b', 'qwen3:8b', 'gemma3:12b'],
    requiresApiKey: false,
    protocol: 'openai-compatible'
  },
  custom: {
    id: 'custom',
    label: '自定义兼容接口',
    description: '任意兼容 OpenAI Chat Completions 协议的服务端点',
    defaultBaseURL: '',
    defaultModel: '',
    suggestedModels: [],
    requiresApiKey: true,
    protocol: 'openai-compatible'
  }
}

export type ToolRiskLevel = 'read' | 'mutate' | 'destructive'

export type ToolApprovalPolicy = 'auto' | 'confirm' | 'disabled'

export type ToolCategory =
  | 'interaction'
  | 'player'
  | 'queue'
  | 'search'
  | 'web'
  | 'playlist'
  | 'audio'
  | 'local'
  | 'navigation'
  | 'settings'
  | 'social'
  | 'plugin'
  | 'skill'

export interface AgentToolDescriptor {
  name: string
  title: string
  description: string
  category: ToolCategory
  risk: ToolRiskLevel
  defaultPolicy: ToolApprovalPolicy
  effectivePolicy: ToolApprovalPolicy
  source: 'builtin' | 'plugin'
  pluginId?: string
  pluginName?: string
  parameterSummary?: string[]
}

/**
 * 思考强度档位（并集覆盖 DeepSeek / OpenAI / Anthropic / Google 官方档位）：
 * 具体某个模型支持哪些档位、能否彻底关掉思考，由主进程查询各官方 `@ai-sdk/*`
 * 的 `*ModelCapabilities(modelId)` 实时返回（`AgentReasoningProfile`），前端据此动态渲染菜单。
 */
export type AgentReasoningEffort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type AgentReasoningLevel = 'auto' | 'off' | AgentReasoningEffort

export const AGENT_REASONING_EFFORT_ORDER: readonly AgentReasoningEffort[] = [
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max'
]

export const AGENT_REASONING_LEVELS: readonly AgentReasoningLevel[] = [
  'auto',
  'off',
  ...AGENT_REASONING_EFFORT_ORDER
]

export interface AgentReasoningProfile {
  /** 当前协议+模型是否支持思考强度调节 */
  supported: boolean
  /** 模型是否允许彻底关闭思考（如 deepseek-flash 允许，claude-sonnet-5-5 / gpt-6.2-sol 不允许） */
  canDisable: boolean
  /** 该模型官方支持的思考强度档位（按从低到高排列） */
  efforts: AgentReasoningEffort[]
}

/** 服务商实时模型列表（来自官方 GET /models，失败时回落到预置列表） */
export interface AgentModelInfo {
  id: string
  label?: string
}

export interface AgentModelListResult {
  models: AgentModelInfo[]
  source: 'live' | 'fallback'
  fetchedAt: number
  error?: string
}

/**
 * 协议级快速判断（仅用于首屏未拿到精确 profile 前的同步兜底）：
 * 四大官方协议均通过 `@ai-sdk/*` 的模型能力表精确控制；openai-compatible 暂不透传未知参数。
 */
export function supportsReasoningControl(config: Pick<AgentConfig, 'provider'>): boolean {
  const protocol = (AGENT_PROVIDER_PRESETS[config.provider] ?? AGENT_PROVIDER_PRESETS.deepseek)
    .protocol
  return (
    protocol === 'deepseek' ||
    protocol === 'openai' ||
    protocol === 'anthropic' ||
    protocol === 'google'
  )
}

export interface AgentConfig {
  /** Master switch controlling whether Host AI service is enabled (default `true`). */
  enabled?: boolean
  /** 路由模式：官方小鱼干托管代理 vs 自带 API Key（默认保留 BYOK，兼容存量用户） */
  routeMode?: AgentRouteMode
  /** 托管模式下选中的后端模型 Key */
  managedModelKey?: string
  /** 托管模式下选中的模型显示名（仅展示兜底） */
  managedModelName?: string
  provider: AgentProviderId
  apiKey: string
  baseURL: string
  model: string
  /** Per-provider saved credentials & model preferences so switching providers never loses keys */
  profiles?: Partial<
    Record<
      AgentProviderId,
      {
        apiKey?: string
        baseURL?: string
        model?: string
      }
    >
  >
  temperature: number
  /** 主对话的思考强度（仅在 `supportsReasoningControl` 为 true 时生效），默认 'auto' */
  reasoningLevel?: AgentReasoningLevel
  maxSteps: number
  customInstructions: string
  /** Optional self-hosted SearXNG base URL (e.g. `http://127.0.0.1:8080`) for unlimited zero-key search */
  searxngUrl?: string
  /** User overrides per tool name ('auto' | 'confirm' | 'disabled') */
  toolPolicies: Record<string, ToolApprovalPolicy>
  /** Built-in or custom skill IDs explicitly disabled by user */
  disabledSkillIds: string[]
  /** Whether to inject live playback & route snapshot into each turn */
  includeLiveContext: boolean
  /** Show topbar Copilot entry button */
  showTopbarEntry: boolean
}

export const DEFAULT_AGENT_CONFIG: AgentConfig = {
  enabled: true,
  routeMode: 'custom_byok',
  managedModelKey: 'ceru-deepseek-v4',
  managedModelName: 'DeepSeek V4 (极速)',
  provider: 'deepseek',
  apiKey: '',
  baseURL: AGENT_PROVIDER_PRESETS.deepseek.defaultBaseURL,
  model: AGENT_PROVIDER_PRESETS.deepseek.defaultModel,
  profiles: {},
  temperature: 0.55,
  reasoningLevel: 'auto',
  maxSteps: 14,
  customInstructions: '',
  searxngUrl: '',
  toolPolicies: {},
  disabledSkillIds: [],
  includeLiveContext: true,
  showTopbarEntry: true
}

export interface AgentSkill {
  id: string
  name: string
  description: string
  icon: string
  builtin: boolean
  /** Provenance of the skill: built-in app skill, user-created habit, or plugin-contributed skill */
  source?: 'builtin' | 'custom' | 'plugin'
  /** Runtime pluginId when `source === 'plugin'` */
  pluginId?: string
  /** Declared manifest plugin ID when `source === 'plugin'` */
  pluginPublicId?: string
  /** Human-readable plugin name when `source === 'plugin'` */
  pluginName?: string
  /** Resolved callable AI tool names associated with this skill */
  associatedTools?: string[]
  enabled: boolean
  /** Always inject into system prompt vs match by intent / load via activate_skill */
  alwaysActive?: boolean
  /** Trigger keywords for automatic contextual activation */
  triggers: string[]
  /** Suggested starter prompts exposed by this skill in UI */
  examples?: string[]
  /** Full Markdown SOP instructions */
  content: string
  updatedAt?: number
}

export interface AgentSkillInput {
  id?: string
  name: string
  description: string
  icon?: string
  alwaysActive?: boolean
  triggers: string[]
  examples?: string[]
  content: string
  enabled?: boolean
}

export interface AgentTrackPreview {
  songmid: string
  name: string
  singer: string
  albumName?: string
  source: string
  interval?: string
  img?: string
  qualities?: string[]
}

export interface AgentFollowUpSuggestion {
  label: string
  prompt: string
}

export type AgentWelcomeCategory = 'curate' | 'social' | 'story' | 'tuning'

export interface AgentWelcomeItem {
  category: AgentWelcomeCategory
  title: string
  prompt: string
}

export interface AgentWelcomeDigest {
  headline: string
  subtitle: string
  items: AgentWelcomeItem[]
  generatedAt: number
  contextKey: string
  isAiGenerated?: boolean
}

export type AgentMessagePart =
  | {
      type: 'text'
      text: string
    }
  | {
      type: 'reasoning'
      text: string
      /** 首个思考 token 到达时间 */
      startedAt?: number
      /** 最后一个思考 token 到达时间（用于「已思考 N 秒」） */
      endedAt?: number
    }
  | {
      type: 'tool-call'
      toolCallId: string
      toolName: string
      title: string
      category: ToolCategory
      risk: ToolRiskLevel
      source: 'builtin' | 'plugin'
      pluginName?: string
      args: Record<string, unknown>
      status:
        | 'running'
        | 'awaiting-approval'
        | 'awaiting-input'
        | 'completed'
        | 'denied'
        | 'error'
      result?: unknown
      summary?: string
      tracks?: AgentTrackPreview[]
      error?: string
      startedAt: number
      completedAt?: number
    }

export interface AgentMessage {
  id: string
  role: 'user' | 'assistant'
  parts: AgentMessagePart[]
  activeSkills?: Array<{ id: string; name: string }>
  followUps?: AgentFollowUpSuggestion[]
  createdAt: number
  status?: 'streaming' | 'completed' | 'cancelled' | 'error'
  error?: string
  errorCode?: string
  usageMeta?: AgentUsageMeta
}

export interface AgentSessionSummary {
  id: string
  title: string
  aiTitleGenerated?: boolean
  updatedAt: number
  createdAt: number
  messageCount: number
  preview: string
}

export interface AgentSession extends AgentSessionSummary {
  messages: AgentMessage[]
}

export interface AgentOpenedCollectionContext {
  kind:
    | 'local_playlist'
    | 'online_playlist'
    | 'online_leaderboard'
    | 'cloud_playlist'
    | 'shared_playlist'
  id: string
  title?: string
  source?: string
  author?: string
  total?: number
  description?: string
}

export interface AgentLiveContextSnapshot {
  route: {
    path: string
    name?: string
    params?: Record<string, unknown>
    query?: Record<string, unknown>
  }
  activeView?: {
    fullPlayOpen?: boolean
    openedCollection?: AgentOpenedCollectionContext
    searchKeyword?: string
    settingsCategory?: string
    pluginPage?: {
      pluginId: string
      pageId: string
      title?: string
    }
  }
  player: {
    status: 'playing' | 'paused' | 'idle'
    currentTrack: AgentTrackPreview | null
    positionSec: number
    durationSec: number
    volume: number
    playMode: string
    queueLength: number
  }
  musicSource: {
    activeSource: string
    availableSources: Array<{
      id: string
      name: string
      qualities?: string[]
      preferredQuality?: string
    }>
  }
  account?: {
    isAuthenticated: boolean
    nickname?: string
    username?: string
  }
  listenTogether: {
    inRoom: boolean
    roomCode?: string
    role?: string
  }
  theme: {
    theme: string
    isDarkMode: boolean
  }
  audioDsp?: {
    eqEnabled: boolean
    eqPreset: string
    seamlessAutoMix: boolean
    sleepTimerActive: boolean
    sleepRemainingSec?: number
  }
}

export interface AgentApprovalDecision {
  approvalId: string
  decision: 'approve-once' | 'approve-always' | 'deny'
}

export interface AgentQuestionOption {
  label: string
  value: string
  description?: string
  badge?: string
  recommended?: boolean
}

export interface AgentQuestionField {
  id: string
  header?: string
  question: string
  options: AgentQuestionOption[]
  multiSelect?: boolean
  allowCustom?: boolean
  placeholder?: string
}

export type AgentInteractivePromptPayload =
  | {
      kind: 'questions'
      title?: string
      questions: AgentQuestionField[]
    }
  | {
      kind: 'options'
      prompt: string
      description?: string
      options: AgentQuestionOption[]
      selectionMode: 'single' | 'multiple'
      layout: 'pills' | 'cards'
      allowCustom?: boolean
      placeholder?: string
    }

export interface AgentUserInputAnswerItem {
  selected: string[]
  customText?: string
}

export interface AgentUserInputSubmission {
  promptId: string
  action: 'submit' | 'skip'
  answers?: Record<string, AgentUserInputAnswerItem>
}

export type AgentTaskStepStatus = 'pending' | 'in_progress' | 'done' | 'skipped'

export interface AgentTaskPlanStep {
  title: string
  status: AgentTaskStepStatus
}

export interface AgentTaskPlanPayload {
  title: string
  steps: AgentTaskPlanStep[]
  completedCount: number
  totalCount: number
}

export type AgentStreamEvent =
  | {
      type: 'turn-start'
      runId: string
      sessionId: string
      messageId: string
      activeSkills: Array<{ id: string; name: string }>
    }
  | {
      type: 'text-delta'
      runId: string
      sessionId: string
      messageId: string
      delta: string
    }
  | {
      type: 'reasoning-delta'
      runId: string
      sessionId: string
      messageId: string
      delta: string
    }
  | {
      type: 'tool-call-start'
      runId: string
      sessionId: string
      messageId: string
      toolCallId: string
      toolName: string
      title: string
      category: ToolCategory
      risk: ToolRiskLevel
      source: 'builtin' | 'plugin'
      pluginName?: string
      args: Record<string, unknown>
    }
  | {
      type: 'tool-approval-required'
      runId: string
      sessionId: string
      messageId: string
      approvalId: string
      toolCallId: string
      toolName: string
      title: string
      risk: ToolRiskLevel
      description: string
      args: Record<string, unknown>
    }
  | {
      type: 'tool-input-required'
      runId: string
      sessionId: string
      messageId: string
      promptId: string
      toolCallId: string
      toolName: string
      title: string
      payload: AgentInteractivePromptPayload
    }
  | {
      type: 'tool-call-result'
      runId: string
      sessionId: string
      messageId: string
      toolCallId: string
      toolName: string
      status: 'completed' | 'denied' | 'error'
      summary?: string
      result?: unknown
      tracks?: AgentTrackPreview[]
      error?: string
      completedAt: number
    }
  | {
      type: 'session-updated'
      session: AgentSessionSummary
    }
  | {
      type: 'turn-suggestions'
      sessionId: string
      messageId: string
      followUps: AgentFollowUpSuggestion[]
    }
  | {
      type: 'turn-usage'
      runId: string
      sessionId: string
      messageId: string
      usage: AgentUsageMeta
    }
  | {
      type: 'turn-finish'
      runId: string
      sessionId: string
      messageId: string
      status: 'completed' | 'cancelled' | 'error'
      error?: string
      errorCode?: string
    }

export interface RendererToolInvokeRequest {
  requestId: string
  toolName: string
  args: Record<string, unknown>
}

export interface RendererToolInvokeResponse {
  requestId: string
  ok: boolean
  result?: unknown
  summary?: string
  tracks?: AgentTrackPreview[]
  error?: string
}
