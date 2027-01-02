import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import pLimit from 'p-limit'
import { clipboard } from 'electron'
import musicSdkMain from '../musicSdk/service'
import pluginService from '../plugin'
import { localMusicIndexService } from '../LocalMusicIndex'
import { musicCacheService } from '../musicCache'
import { configManager } from '../ConfigManager'
import { getNetworkProxyConfig } from '../networkProxy'
import { karaokePacks } from '@common/karaoke'
import { defaultHotkeyConfig, type HotkeyConfig } from '@common/types/hotkeys'
import { trackVault } from './TrackVault'
import { agentStore } from './AgentStore'
import { resolveDeepSeekAuthFromConfig, webSearchService } from './WebSearchService'
import {
  inspectAppLogs,
  inspectPluginLogs,
  redactDiagnosticText
} from './DiagnosticInspector'
import type { AIToolInputSchema, AIToolSchemaNode } from '@shiqianjiang/ceru-plugin-sdk'
import type {
  AgentConfig,
  AgentInteractivePromptPayload,
  AgentLiveContextSnapshot,
  AgentQuestionField,
  AgentQuestionOption,
  AgentSkill,
  AgentTaskPlanPayload,
  AgentToolDescriptor,
  AgentTrackPreview,
  AgentUserInputAnswerItem,
  ToolApprovalPolicy,
  ToolCategory,
  ToolRiskLevel
} from '@common/agent/types'

export interface ToolExecutionOutcome {
  llmOutput: unknown
  summary?: string
  tracks?: AgentTrackPreview[]
}

export interface InternalToolSpec {
  name: string
  title: string
  description: string
  category: ToolCategory
  risk: ToolRiskLevel
  defaultPolicy: ToolApprovalPolicy
  source: 'builtin' | 'plugin'
  pluginId?: string
  pluginName?: string
  parameterSummary: string[]
  inputSchema: z.ZodTypeAny
  run: (
    input: any,
    ctx: {
      abortSignal?: AbortSignal
      toolCallId?: string
      managedSearchAuth?: {
        apiKey: string
        baseURL: string
        mode: 'managed_proxy'
        onUsage?: (usage: {
          modelKey: string
          modelName: string
          costMilli: number
          balanceAfterMilli?: number
        }) => void
      } | null
    }
  ) => Promise<ToolExecutionOutcome>
}

export interface ToolRuntimeCallbacks {
  invokeRendererTool: (
    toolName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ) => Promise<{
    result?: unknown
    summary?: string
    tracks?: AgentTrackPreview[]
  }>
  getLiveContext: () => AgentLiveContextSnapshot | null
  onToolStart?: (payload: {
    toolCallId: string
    spec: InternalToolSpec
    args: Record<string, unknown>
  }) => void
  requestApproval?: (payload: {
    toolCallId: string
    spec: InternalToolSpec
    args: Record<string, unknown>
    signal?: AbortSignal
  }) => Promise<'approved' | 'denied'>
  requestUserInput?: (payload: {
    toolCallId: string
    spec: InternalToolSpec
    promptPayload: AgentInteractivePromptPayload
    signal?: AbortSignal
  }) => Promise<{
    action: 'submit' | 'skip' | 'cancelled'
    answers?: Record<string, AgentUserInputAnswerItem>
  }>
  onToolFinish?: (payload: {
    toolCallId: string
    spec: InternalToolSpec
    status: 'completed' | 'denied' | 'error'
    summary?: string
    result?: unknown
    tracks?: AgentTrackPreview[]
    error?: string
  }) => void
}

function sanitizeToolSegment(id: string): string {
  return id.replace(/[^a-zA-Z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, 28)
}

function isInternalPluginAction(actionId: string, descriptor: any): boolean {
  if (!actionId) return true
  const internalNames = new Set([
    'render',
    'comments.get',
    'comments.hot',
    'album.list',
    'playlist.parse',
    'recognize'
  ])
  if (internalNames.has(actionId)) return true
  if (/^(?:_|internal|ui\.|view\.|page\.|host\.|rpc\.|bridge\.)/i.test(actionId)) return true
  const pagePredicates = new Set(
    [...(descriptor?.pages ?? []), ...(descriptor?.providers ?? [])]
      .map((entry: any) => entry?.when?.predicate)
      .filter(Boolean)
  )
  return pagePredicates.has(actionId)
}

type LyricDocument = Partial<
  Pick<import('@shiqianjiang/ceru-plugin-sdk').CrLyric, 'plainText' | 'lines'>
>

function extractLyricText(
  result?: (LyricDocument & { crlyric?: LyricDocument; lyric?: string; tlyric?: string }) | string
): string {
  if (!result) return ''
  if (typeof result === 'string') return result.trim().slice(0, 9000)
  const document = result.crlyric ?? result
  const lines = Array.isArray(document.lines) ? document.lines : []
  const originals = lines
    .map((line) => line.text?.trim() || line.words?.map((word) => word.text).join('').trim())
    .filter(Boolean)
  const original = originals.join('\n') || document.plainText?.trim() || result.lyric?.trim()
  if (!original) return ''
  const translation =
    lines
      .flatMap((line) => {
        const alternatives = line.translations?.map((entry) => entry.text.trim()).filter(Boolean)
        return alternatives?.length ? alternatives : [line.translation?.trim()]
      })
      .filter(Boolean)
      .join('\n') || result.tlyric?.trim()
  return (translation ? `${original}\n\n【翻译歌词】\n${translation}` : original).slice(0, 9000)
}

/**
 * Score candidate track quality & authenticity for `music_batch_search`
 * so original studio versions beat unwanted accompaniments / ringtones / random DJ remixes.
 */
function scoreCandidateTrack(
  candidate: any,
  targetTitle: string,
  targetArtist?: string,
  preferOriginal = true
): number {
  const name = String(candidate?.name || '').toLowerCase()
  const singer = String(candidate?.singer || '').toLowerCase()
  const wantTitle = targetTitle.trim().toLowerCase()
  const wantArtist = (targetArtist || '').trim().toLowerCase()

  let score = 0
  if (name === wantTitle) score += 50
  else if (name.startsWith(wantTitle)) score += 35
  else if (name.includes(wantTitle)) score += 20

  if (wantArtist) {
    if (singer.includes(wantArtist)) score += 45
    else {
      const parts = wantArtist.split(/[/、,&\s]+/).filter(Boolean)
      if (parts.some((p) => singer.includes(p))) score += 25
      else score -= 15
    }
  }

  if (preferOriginal) {
    if (/伴奏|instrumental|karaoke|卡拉ok|纯伴奏|消音/i.test(name) && !/伴奏/i.test(wantTitle)) {
      score -= 60
    }
    if (/dj版|dj慢摇|铃声|串烧|片段|试听版|cover|翻唱/i.test(name) && !/dj|cover|翻唱/i.test(wantTitle)) {
      score -= 35
    }
  }

  const types = Array.isArray(candidate?.types) ? candidate.types : []
  if (types.length > 0) score += 8

  return score
}

const MANAGED_MEMORY_HEADER = '【小酱记住的偏好】'

function parseCustomInstructionsMemory(raw: string): {
  manualText: string
  memories: string[]
} {
  const normalized = String(raw || '').replace(/\r\n/g, '\n')
  const markerIdx = normalized.indexOf(MANAGED_MEMORY_HEADER)
  if (markerIdx === -1) {
    return {
      manualText: normalized.trim(),
      memories: []
    }
  }
  const manualText = normalized.slice(0, markerIdx).trim()
  const tail = normalized.slice(markerIdx + MANAGED_MEMORY_HEADER.length)
  const memories = tail
    .split('\n')
    .map((line) => line.replace(/^\s*[-*•\d.)]+\s*/, '').trim())
    .filter(Boolean)
  return { manualText, memories }
}

function serializeCustomInstructionsMemory(manualText: string, memories: string[]): string {
  const cleanManual = manualText.trim()
  const cleanMemories = memories.map((m) => m.trim()).filter(Boolean)
  if (cleanMemories.length === 0) {
    return cleanManual
  }
  const memoryBlock = `${MANAGED_MEMORY_HEADER}\n${cleanMemories.map((m) => `- ${m}`).join('\n')}`
  return cleanManual ? `${cleanManual}\n\n${memoryBlock}` : memoryBlock
}

const rawOptionInputSchema = z.union([
  z.string().min(1),
  z.object({
    label: z.string().min(1).describe('展示给用户的简短选项名称（2~16 字）'),
    value: z.string().optional().describe('选项返回值，省略时默认同 label'),
    description: z.string().max(120).optional().describe('一句话补充说明该选项的特点'),
    badge: z.string().max(16).optional().describe('可选角标标签，如“无损”、“最稳”、“私藏”'),
    recommended: z.boolean().optional().describe('是否为小酱首推项')
  })
])

function normalizePromptOptions(
  rawOptions: Array<
    | string
    | {
        label: string
        value?: string
        description?: string
        badge?: string
        recommended?: boolean
      }
  > = []
): AgentQuestionOption[] {
  const seen = new Set<string>()
  const result: AgentQuestionOption[] = []
  for (const item of rawOptions) {
    const obj = typeof item === 'string' ? { label: item } : item
    const label = String(obj.label || '').trim()
    if (!label) continue
    const value = String(obj.value || label).trim() || label
    if (seen.has(value)) continue
    seen.add(value)
    result.push({
      label,
      value,
      ...(obj.description?.trim() ? { description: obj.description.trim() } : {}),
      ...(obj.badge?.trim() ? { badge: obj.badge.trim() } : {}),
      ...(obj.recommended ? { recommended: true } : {})
    })
  }
  return result
}

export function buildBuiltinToolSpecs(callbacks?: ToolRuntimeCallbacks): InternalToolSpec[] {
  const requireCallbacks = (): ToolRuntimeCallbacks => {
    if (!callbacks) throw new Error('Tool runtime callbacks not bound')
    return callbacks
  }

  const collectEnabledPluginProviders = (): Array<{
    id: string
    name: string
    qualities: string[]
  }> => {
    const live = callbacks?.getLiveContext()
    const byId = new Map<string, { id: string; name: string; qualities: string[] }>()

    const upsert = (id: string, name?: string, qualities?: readonly string[]) => {
      const cleanId = String(id || '').trim()
      if (!cleanId || cleanId === 'local') return
      const existing = byId.get(cleanId)
      const cleanQualities = Array.isArray(qualities)
        ? qualities.map((q) => String(q || '').trim()).filter(Boolean)
        : []
      if (!existing) {
        byId.set(cleanId, {
          id: cleanId,
          name: String(name || cleanId).trim() || cleanId,
          qualities: cleanQualities
        })
      } else {
        if ((!existing.name || existing.name === existing.id) && name?.trim()) {
          existing.name = name.trim()
        }
        if (!existing.qualities.length && cleanQualities.length) {
          existing.qualities = cleanQualities
        }
      }
    }

    if (live?.musicSource?.availableSources?.length) {
      // Put activeSource first if available
      const activeId = live.musicSource.activeSource
      const activeItem = live.musicSource.availableSources.find((item) => item.id === activeId)
      if (activeItem) {
        upsert(activeItem.id, activeItem.name, activeItem.qualities)
      }
      for (const item of live.musicSource.availableSources) {
        upsert(item.id, item.name, item.qualities)
      }
    } else if (live?.musicSource?.activeSource && live.musicSource.activeSource !== 'local') {
      upsert(live.musicSource.activeSource)
    }

    try {
      const plugins = pluginService.snapshotPlugins()
      for (const p of plugins) {
        if (p.enabled && p.descriptor?.providers?.length) {
          for (const pr of p.descriptor.providers) {
            if (pr?.id) {
              upsert(pr.id, pr.name, pr.qualities)
            }
          }
        }
      }
    } catch {}

    return [...byId.values()]
  }

  trackVault.setProviderMetaResolver((sourceId: string) => {
    if (!sourceId || sourceId === 'local') return undefined
    const found = collectEnabledPluginProviders().find((p) => p.id === sourceId)
    if (!found) return undefined
    return {
      sourceName: found.name,
      pluginQualities: found.qualities
    }
  })

  const collectEnabledOnlineSources = (): string[] => {
    return collectEnabledPluginProviders().map((p) => p.id)
  }

  const resolveOnlineSource = (
    explicit?: string
  ): { id: string; name: string; fallbackFrom?: string } => {
    const providers = collectEnabledPluginProviders()
    if (!providers.length) {
      throw new Error(
        '当前尚未安装或启用任何提供在线音源的插件，无法执行在线音乐检索。可改用 local_list_tracks 查找本地音乐，或引导用户在「设置 -> 插件管理 / 插件市场」启用音源插件。'
      )
    }

    const raw = typeof explicit === 'string' ? explicit.trim() : ''
    if (!raw) {
      return { id: providers[0].id, name: providers[0].name }
    }

    const lower = raw.toLowerCase()
    const matched =
      providers.find((p) => p.id === raw) ??
      providers.find((p) => p.id.toLowerCase() === lower) ??
      providers.find(
        (p) => p.name.toLowerCase() === lower || p.name.toLowerCase().includes(lower)
      )

    if (matched) {
      return { id: matched.id, name: matched.name }
    }

    // Requested source is not provided by any active plugin -> gracefully fall back to primary active plugin source
    return {
      id: providers[0].id,
      name: providers[0].name,
      fallbackFrom: raw
    }
  }

  return [
    // ==================== 1. Skills Meta-Tool ====================
    {
      name: 'skill_activate',
      title: '加载技能规范',
      description:
        '按 skillId 读取对应 SKILL.md 的完整操作规范。仅在目录中存在尚未激活的相关领域技能时按需调用。',
      category: 'skill',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['skillId'],
      inputSchema: z.object({
        skillId: z.string().describe('技能目录中的 skillId')
      }),
      run: async ({ skillId }) => {
        const cleanQuery = String(skillId || '').trim()
        const enabledSkills = agentStore.listSkills().filter((s) => s.enabled)
        const skill =
          enabledSkills.find((s) => s.id === cleanQuery) ??
          enabledSkills.find(
            (s) => s.source === 'plugin' && s.id.endsWith(`:${cleanQuery}`)
          )
        if (!skill) {
          return {
            llmOutput: {
              found: false,
              availableSkills: enabledSkills.map((s) => ({
                id: s.id,
                name: s.name,
                description: s.description,
                ...(s.source === 'plugin'
                  ? {
                      source: 'plugin',
                      pluginName: s.pluginName,
                      associatedTools: s.associatedTools
                    }
                  : {})
              }))
            },
            summary: `未找到技能 ${cleanQuery}，已返回可用技能目录`
          }
        }
        return {
          llmOutput: {
            id: skill.id,
            name: skill.name,
            ...(skill.source === 'plugin'
              ? {
                  source: 'plugin',
                  pluginId: skill.pluginPublicId || skill.pluginId,
                  pluginName: skill.pluginName,
                  associatedTools: skill.associatedTools ?? []
                }
              : {}),
            instructions: skill.content
          },
          summary: `已装载${skill.pluginName ? `「${skill.pluginName}」插件技能` : ''}「${skill.name}」知识包`
        }
      }
    },

    // ==================== 1b. Interactive HITL Question, Options, Task Plan & Memory ====================
    {
      name: 'present_options',
      title: '提供快捷点选选项',
      description:
        '在对话流中渲染可视化点选胶囊或卡片（2~8 个选项），挂起当前步骤等待用户一键点选后立即恢复执行。适用于：用户意图开放或模糊（如“歌荒了推点歌”、“换个心情”）、存在多个候选版本/音质/歌单处理分支需用户拍板。严禁在用户指令已明确时画蛇添足提问。',
      category: 'interaction',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['prompt', 'options', 'selectionMode?', 'layout?', 'allowCustom?'],
      inputSchema: z.object({
        prompt: z
          .string()
          .min(1)
          .max(120)
          .describe('选项面板顶部的简明引导问题（如“今晚想往哪个氛围换换口味？”）'),
        description: z.string().max(160).optional().describe('可选的一句话补充背景说明'),
        options: z
          .array(rawOptionInputSchema)
          .min(2)
          .max(8)
          .describe('2~8 个候选选项，可传字符串或带 description / recommended 的对象'),
        selectionMode: z
          .enum(['single', 'multiple'])
          .optional()
          .describe('single 单选（默认，点击即确认）| multiple 多选（勾选后点击确认）'),
        layout: z
          .enum(['pills', 'cards'])
          .optional()
          .describe('pills 紧凑胶囊排布 | cards 带描述说明的卡片（含 description 时默认 cards）'),
        allowCustom: z
          .boolean()
          .optional()
          .describe('是否额外提供“其他想法…”自定义输入框，默认 false'),
        placeholder: z.string().max(60).optional().describe('开启 allowCustom 时的输入框占位文案')
      }),
      run: async (input, { abortSignal, toolCallId }) => {
        const cb = requireCallbacks()
        if (!cb.requestUserInput) {
          throw new Error('当前运行环境不支持交互式选项挂起')
        }
        const normalizedOptions = normalizePromptOptions(input.options)
        if (normalizedOptions.length < 2) {
          throw new Error('present_options 至少需要 2 个不重复的有效选项')
        }
        const hasDescriptions = normalizedOptions.some((o) => Boolean(o.description))
        const promptPayload: AgentInteractivePromptPayload = {
          kind: 'options',
          prompt: input.prompt.trim(),
          ...(input.description?.trim() ? { description: input.description.trim() } : {}),
          options: normalizedOptions,
          selectionMode: input.selectionMode === 'multiple' ? 'multiple' : 'single',
          layout: input.layout ?? (hasDescriptions ? 'cards' : 'pills'),
          allowCustom: Boolean(input.allowCustom),
          ...(input.placeholder?.trim() ? { placeholder: input.placeholder.trim() } : {})
        }

        const response = await cb.requestUserInput({
          toolCallId: toolCallId || '',
          spec: {
            name: 'present_options',
            title: '提供快捷点选选项'
          } as InternalToolSpec,
          promptPayload,
          signal: abortSignal
        })

        if (response.action === 'cancelled') {
          throw new Error('操作已取消')
        }

        if (response.action === 'skip') {
          return {
            llmOutput: {
              status: 'skipped',
              promptPayload,
              message: '用户跳过了选项选择，请直接按你最推荐的默认方案继续执行。'
            },
            summary: '已跳过选项（按默认方案继续）'
          }
        }

        const ans = response.answers?.options ?? { selected: [] }
        const optionMap = new Map(normalizedOptions.map((o) => [o.value, o.label]))
        const selectedValues = Array.isArray(ans.selected) ? ans.selected : []
        const selectedLabels = selectedValues.map((v) => optionMap.get(v) || v)
        const customText = ans.customText?.trim() || undefined
        const displayPieces = [...selectedLabels, ...(customText ? [customText] : [])]
        const displaySummary = displayPieces.length ? displayPieces.join('、') : '默认推荐'

        return {
          llmOutput: {
            status: 'selected',
            promptPayload,
            selectedValues,
            selectedLabels,
            ...(customText ? { customText } : {})
          },
          summary: `已选择：${displaySummary.slice(0, 48)}`
        }
      }
    },

    {
      name: 'ask_user_question',
      title: '向用户发起结构化提问',
      description:
        '在对话流中弹出多维结构化问卷卡片（1~4 个问题，支持单选、多选、“其他”自定义补充或自由输入），挂起等待用户一次性填完后恢复执行。适用于：定制专属大歌单、多条件曲库整理或复杂偏好采集（如同时确认曲风+语种+场景）。若仅单一维度二选一/多选一，优先用更轻量的 present_options；若用户需求已明确，直接执行业务工具切勿盘问。',
      category: 'interaction',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['questions', 'title?'],
      inputSchema: z.object({
        title: z.string().max(60).optional().describe('问卷面板标题，如“定制你的深夜专属歌单”'),
        questions: z
          .array(
            z.object({
              id: z.string().max(32).optional().describe('问题键名，如 genre / language / mood'),
              header: z
                .string()
                .max(12)
                .optional()
                .describe('2~6 字短页签标题，如“曲风”、“语种”、“场景”'),
              question: z.string().min(1).max(140).describe('向用户提问的具体句子'),
              options: z
                .array(rawOptionInputSchema)
                .max(8)
                .optional()
                .describe('预设候选项列表（2~8 项）；若不传或为空数组则渲染为纯自由文本输入框'),
              multiSelect: z.boolean().optional().describe('是否允许多选，默认 false'),
              allowCustom: z
                .boolean()
                .optional()
                .describe('在预设选项外是否允许用户勾选“其他”填写自定义内容，默认 true'),
              placeholder: z.string().max(60).optional().describe('自定义输入或自由文本占位提示')
            })
          )
          .min(1)
          .max(4)
          .describe('1~4 个结构化问题，一次性收集齐关键维度，避免多轮零碎追问')
      }),
      run: async (input, { abortSignal, toolCallId }) => {
        const cb = requireCallbacks()
        if (!cb.requestUserInput) {
          throw new Error('当前运行环境不支持交互式提问挂起')
        }

        const usedIds = new Set<string>()
        const questions: AgentQuestionField[] = input.questions.map((q: any, idx: number) => {
          const baseId =
            String(q.id || `q${idx + 1}`)
              .trim()
              .replace(/[^a-zA-Z0-9_-]/g, '_') || `q${idx + 1}`
          let finalId = baseId
          let suffix = 2
          while (usedIds.has(finalId)) {
            finalId = `${baseId}_${suffix++}`
          }
          usedIds.add(finalId)

          const normalizedOpts = normalizePromptOptions(q.options || [])
          return {
            id: finalId,
            ...(q.header?.trim() ? { header: q.header.trim() } : {}),
            question: q.question.trim(),
            options: normalizedOpts,
            multiSelect: Boolean(q.multiSelect),
            allowCustom: normalizedOpts.length === 0 ? true : q.allowCustom !== false,
            ...(q.placeholder?.trim() ? { placeholder: q.placeholder.trim() } : {})
          }
        })

        const promptPayload: AgentInteractivePromptPayload = {
          kind: 'questions',
          ...(input.title?.trim() ? { title: input.title.trim() } : {}),
          questions
        }

        const response = await cb.requestUserInput({
          toolCallId: toolCallId || '',
          spec: {
            name: 'ask_user_question',
            title: '向用户发起结构化提问'
          } as InternalToolSpec,
          promptPayload,
          signal: abortSignal
        })

        if (response.action === 'cancelled') {
          throw new Error('操作已取消')
        }

        if (response.action === 'skip') {
          return {
            llmOutput: {
              status: 'skipped',
              promptPayload,
              message: '用户选择跳过问卷提问，请直接按小酱拿手的默认推荐方案继续执行。'
            },
            summary: '已跳过提问（按默认方案继续）'
          }
        }

        const rawAnswers = response.answers ?? {}
        const structuredAnswers = questions.map((q) => {
          const item = rawAnswers[q.id] ?? { selected: [] }
          const optMap = new Map(q.options.map((o) => [o.value, o.label]))
          const selectedValues = Array.isArray(item.selected) ? item.selected : []
          const selectedLabels = selectedValues.map((v) => optMap.get(v) || v)
          const customText = item.customText?.trim() || undefined
          return {
            id: q.id,
            header: q.header || q.question,
            question: q.question,
            selectedValues,
            selectedLabels,
            ...(customText ? { customText } : {})
          }
        })

        const briefParts = structuredAnswers
          .map((a) => {
            const vals = [...a.selectedLabels, ...(a.customText ? [a.customText] : [])]
            if (!vals.length) return ''
            const tag = a.header.length <= 8 ? a.header : a.id
            return `${tag}=${vals.join('/')}`
          })
          .filter(Boolean)

        return {
          llmOutput: {
            status: 'answered',
            promptPayload,
            answers: structuredAnswers
          },
          summary: briefParts.length
            ? `已收集偏好：${briefParts.join(' · ').slice(0, 56)}`
            : '用户已提交回答'
        }
      }
    },

    {
      name: 'update_task_plan',
      title: '更新任务执行清单',
      description:
        '非阻塞进度工具：在对话流中渲染或刷新多步复杂任务的可视化步骤清单与进度条（3~10 步）。仅在执行包含 3 个及以上独立阶段的长链路任务（如多歌单跨源整理+去重+同步+音效联动）时调用；1~2 步常规操作切勿调用。',
      category: 'interaction',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['title', 'steps'],
      inputSchema: z.object({
        title: z.string().min(1).max(60).describe('任务总标题，如“合并去重歌单并配置深夜助眠模式”'),
        steps: z
          .array(
            z.object({
              title: z.string().min(1).max(60).describe('简明步骤标题（4~20 字）'),
              status: z
                .enum(['pending', 'in_progress', 'done', 'skipped'])
                .describe('步骤当前状态：pending 待执行 | in_progress 进行中 | done 已完成 | skipped 已跳过')
            })
          )
          .min(2)
          .max(10)
          .describe('按执行顺序排列的完整步骤列表')
      }),
      run: async ({ title, steps }) => {
        const normalizedSteps = steps.map((s: any) => ({
          title: String(s.title || '').trim(),
          status: s.status as 'pending' | 'in_progress' | 'done' | 'skipped'
        }))
        const completedCount = normalizedSteps.filter(
          (s: any) => s.status === 'done' || s.status === 'skipped'
        ).length
        const totalCount = normalizedSteps.length
        const activeStep =
          normalizedSteps.find((s: any) => s.status === 'in_progress') ??
          normalizedSteps[normalizedSteps.length - 1]

        const plan: AgentTaskPlanPayload = {
          title: title.trim(),
          steps: normalizedSteps,
          completedCount,
          totalCount
        }

        return {
          llmOutput: {
            kind: 'task-plan',
            plan
          },
          summary: `任务进度 ${completedCount}/${totalCount}${activeStep ? ` · ${activeStep.title}` : ''}`
        }
      }
    },

    {
      name: 'memory_preference_manage',
      title: '长期偏好记忆管理',
      description:
        '跨会话长期记忆基建：读取(get)、记住(remember)或移除(forget)用户的长期听歌口味、雷点习惯与软件偏好（如“偏爱日系ACG与女声”、“不听DJ慢摇版”、“下载优先选无损”）。不会覆盖用户手动填写的自定义指令。',
      category: 'interaction',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['action', 'preference?'],
      inputSchema: z.object({
        action: z
          .enum(['get', 'remember', 'forget'])
          .describe('get 查看当前已记住的偏好 | remember 新增一条长期偏好 | forget 按关键词移除某条偏好'),
        preference: z
          .string()
          .max(120)
          .optional()
          .describe(
            'remember 时为精炼的一句话偏好（如“喜欢 City Pop 与千禧华语，排斥 DJ 慢摇版”）；forget 时为要忘掉的关键词'
          )
      }),
      run: async ({ action, preference }) => {
        const cfg = agentStore.getConfig()
        const { manualText, memories } = parseCustomInstructionsMemory(cfg.customInstructions)

        if (action === 'get') {
          return {
            llmOutput: {
              rememberedPreferences: memories,
              hasManualInstructions: Boolean(manualText)
            },
            summary: memories.length
              ? `已读取 ${memories.length} 条长期偏好记忆`
              : '暂无已记录的长期偏好'
          }
        }

        const cleanPref = String(preference || '')
          .replace(/^[-*•\s]+/, '')
          .replace(/\s+/g, ' ')
          .trim()
        if (!cleanPref) {
          throw new Error('请提供非空的 preference 内容')
        }

        if (action === 'remember') {
          const normKey = cleanPref.toLowerCase()
          const nextList = memories.some((m) => m.toLowerCase() === normKey)
            ? [...memories]
            : [...memories, cleanPref]
          const capped = nextList.slice(-25)
          const nextCustom = serializeCustomInstructionsMemory(manualText, capped)
          await agentStore.updateConfig({ customInstructions: nextCustom })
          return {
            llmOutput: {
              remembered: cleanPref,
              totalMemories: capped.length,
              rememberedPreferences: capped
            },
            summary: `已记住偏好：${cleanPref.slice(0, 36)}`
          }
        }

        const targetLower = cleanPref.toLowerCase()
        const remaining = memories.filter((m) => !m.toLowerCase().includes(targetLower))
        const removedCount = memories.length - remaining.length
        if (removedCount > 0) {
          const nextCustom = serializeCustomInstructionsMemory(manualText, remaining)
          await agentStore.updateConfig({ customInstructions: nextCustom })
        }
        return {
          llmOutput: {
            removedCount,
            rememberedPreferences: remaining
          },
          summary:
            removedCount > 0
              ? `已移除 ${removedCount} 条相关偏好记忆`
              : `未找到匹配「${cleanPref}」的记忆条目`
        }
      }
    },

    // ==================== 2. Player, History & Sleep Timer ====================
    {
      name: 'player_get_state',
      title: '读取播放器状态',
      description:
        '读取当前播放曲目（自动注册返回 trackKey）、播放状态、秒数进度、音量、循环模式、EQ 与睡眠定时。当需要当前曲目的 trackKey 或最新实时状态时调用。',
      category: 'player',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: [],
      inputSchema: z.object({}),
      run: async (_, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool('player_get_state', {}, abortSignal)
        const state = (res.result ?? {}) as any
        let currentTrackRecord: Record<string, unknown> | null = null
        let tracks: AgentTrackPreview[] | undefined
        if (state?.rawSong) {
          const reg = trackVault.register(state.rawSong)
          currentTrackRecord = reg.llmRecord
          tracks = [reg.preview]
          delete state.rawSong
        }
        return {
          llmOutput: {
            ...state,
            currentTrack: currentTrackRecord
          },
          summary: res.summary || '已读取当前播放状态',
          tracks
        }
      }
    },

    {
      name: 'player_inspect_pipeline',
      title: '诊断当前歌曲全链路播放与换源轨迹',
      description:
        '深度读取并分析当前歌曲从「插件音源解析 → 自动换源/降级步骤轨迹(playbackTraces) → 本地缓存命中与流传输协议 → HTMLAudioElement 缓冲/错误码 → WebAudio AudioContext 状态/EQ/音效/无感混音增益 → 本机声卡输出/DLNA投屏/一起听房间锁」的完整端到端播放链路，并自动附带涉事插件运行健康度与最近错误日志。当用户遇到“播放失败”、“进度条走但没声音”、“为什么自动换源/音质不对”、“播放卡住/断音”或询问“当前歌曲播放链路”时优先调用。',
      category: 'player',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['historyLimit?'],
      inputSchema: z.object({
        historyLimit: z
          .number()
          .int()
          .min(1)
          .max(12)
          .optional()
          .describe('一并返回最近多少首歌曲的解析/换源历史轨迹(1~12)，默认 5')
      }),
      run: async ({ historyLimit = 5 }, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'player_inspect_pipeline',
          { historyLimit },
          abortSignal
        )
        const payload = ((res.result ?? {}) as Record<string, any>) || {}
        const rawSong = payload._rawSong
        const involvedIds: string[] = Array.isArray(payload._involvedPluginIds)
          ? payload._involvedPluginIds.map((v: unknown) => String(v || '')).filter(Boolean)
          : []
        delete payload._rawSong
        delete payload._involvedPluginIds

        // Scrub any error detail text inside playbackTraces / mediaError before sending to LLM
        if (payload.streamAndElement?.domAudio?.mediaError?.detail) {
          payload.streamAndElement.domAudio.mediaError.detail = redactDiagnosticText(
            payload.streamAndElement.domAudio.mediaError.detail
          )
        }
        if (Array.isArray(payload.resolutionPipeline?.latestTrace?.steps)) {
          for (const step of payload.resolutionPipeline.latestTrace.steps) {
            if (typeof step.detail === 'string') {
              step.detail = redactDiagnosticText(step.detail)
            }
          }
        }
        if (Array.isArray(payload.resolutionPipeline?.recentTraces)) {
          for (const tr of payload.resolutionPipeline.recentTraces) {
            if (typeof tr.lastError === 'string') {
              tr.lastError = redactDiagnosticText(tr.lastError)
            }
          }
        }

        let currentTrackRecord: Record<string, unknown> | null = null
        let tracks: AgentTrackPreview[] | undefined
        if (rawSong) {
          const reg = trackVault.register(rawSong)
          currentTrackRecord = reg.llmRecord
          tracks = [reg.preview]
        }

        const localCache = musicCacheService.inspectSongCache(rawSong)
        const proxyCfg = getNetworkProxyConfig()

        // Enrich involved plugins with main-process health & latest error log lines
        const involvedPluginsHealth: Array<Record<string, unknown>> = []
        for (const pid of involvedIds.slice(0, 6)) {
          const logRes = await inspectPluginLogs({
            pluginIdOrName: pid,
            level: 'warn',
            limit: 4
          })
          const pItem = logRes.plugins[0]
          if (pItem) {
            involvedPluginsHealth.push({
              pluginId: pItem.pluginId,
              manifestId: pItem.manifestId,
              name: pItem.name,
              version: pItem.version,
              status: pItem.status,
              enabled: pItem.enabled,
              ...(pItem.loadError ? { loadError: pItem.loadError } : {}),
              logErrorCount: pItem.logStats.errorCount,
              logWarnCount: pItem.logStats.warnCount,
              recentWarningsOrErrors: pItem.entries
            })
          }
        }

        return {
          llmOutput: {
            ...payload,
            currentTrack: currentTrackRecord,
            localCache,
            networkProxy: {
              mode: proxyCfg.mode,
              ...(proxyCfg.mode === 'custom'
                ? { protocol: proxyCfg.protocol, host: proxyCfg.host, port: proxyCfg.port }
                : {})
            },
            involvedPluginsHealth
          },
          summary: res.summary || '已完成当前歌曲播放链路全量诊断',
          tracks
        }
      }
    },

    {
      name: 'player_control',
      title: '控制播放与音量模式',
      description:
        '执行播放器控制：resume/pause/toggle、next/previous、seek(传 value 秒数)、setVolume(传 value 0-100)、mute/unmute、setMode(传 mode: sequence|random|single)、setRate(传 value 0.5~2.0 倍速)、switchQuality(传 quality 无感热切当前歌曲音质)、openComments/closeComments(全屏歌曲乐评抽屉)、openKaraoke/closeKaraoke(伴唱人声分离面板)、openPlaybackTrace/closePlaybackTrace(歌曲来源链路弹窗)、openQueueDrawer/closeQueueDrawer(右侧播放队列抽屉)。',
      category: 'player',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['action', 'value?', 'mode?', 'quality?'],
      inputSchema: z.object({
        action: z
          .enum([
            'resume',
            'pause',
            'toggle',
            'next',
            'previous',
            'seek',
            'setVolume',
            'mute',
            'unmute',
            'setMode',
            'setRate',
            'switchQuality',
            'openComments',
            'closeComments',
            'openKaraoke',
            'closeKaraoke',
            'openPlaybackTrace',
            'closePlaybackTrace',
            'openQueueDrawer',
            'closeQueueDrawer'
          ])
          .describe('控制动作'),
        value: z
          .number()
          .optional()
          .describe(
            'action=seek 时为目标秒数(>=0)；action=setVolume 时为音量百分比(0~100)；action=setRate 时为倍速(0.5~2.0)'
          ),
        mode: z
          .enum(['sequence', 'random', 'single'])
          .optional()
          .describe('action=setMode 时必填：sequence 列表循环 | random 随机 | single 单曲循环'),
        quality: z
          .string()
          .optional()
          .describe('action=switchQuality 时的目标音质（需在该曲目插件音源支持的 qualities 范围内；省略则取最高可用档位）')
      }),
      run: async (input, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool('player_control', input, abortSignal)
        return {
          llmOutput: res.result ?? { ok: true },
          summary: res.summary
        }
      }
    },

    {
      name: 'player_play_tracks',
      title: '插播指定歌曲',
      description:
        '立即播放 1~5 首指定 trackKeys 并插入当前曲目之后，保留原播放队列其余歌曲。若需用新歌单替换整个队列，改用 queue_replace_and_play；在「一起听」房间内不可用。',
      category: 'player',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['trackKeys'],
      inputSchema: z.object({
        trackKeys: z
          .array(z.string())
          .min(1)
          .max(100)
          .describe('由检索或读取工具返回的真实 trackKey 数组')
      }),
      run: async ({ trackKeys }, { abortSignal }) => {
        const { songs, missing } = trackVault.resolveMany(trackKeys)
        if (!songs.length) {
          throw new Error(
            `无效或已过期的 trackKeys (${missing.join(', ')})，请先调用搜索或歌单工具获取真实曲目`
          )
        }
        const res = await requireCallbacks().invokeRendererTool(
          'player_play_tracks',
          { songs },
          abortSignal
        )
        const previews = songs.map((s) => trackVault.register(s).preview)
        return {
          llmOutput: {
            played: `${songs[0].name} - ${songs[0].singer}`,
            queuedAdditional: Math.max(0, songs.length - 1),
            ...(missing.length ? { skippedMissingKeys: missing } : {})
          },
          summary:
            res.summary ||
            `正在播放《${songs[0].name}》${songs.length > 1 ? ` 等 ${songs.length} 首歌曲` : ''}`,
          tracks: previews.slice(0, 8)
        }
      }
    },

    {
      name: 'player_sleep_timer',
      title: '睡眠定时暂停',
      description:
        '管理睡眠定时暂停：set(传 minutes 倒计时或 stopAfterCurrentTrack=true 播完当前即停，默认渐弱音量)、cancel、status。',
      category: 'player',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['action', 'minutes?', 'stopAfterCurrentTrack?', 'fadeOut?'],
      inputSchema: z.object({
        action: z.enum(['set', 'cancel', 'status']).describe('set 开启 | cancel 取消 | status 查询'),
        minutes: z
          .number()
          .min(1)
          .max(480)
          .optional()
          .describe('action=set 时的倒计时分钟数(1~480)；仅需播完本首即停时省略'),
        stopAfterCurrentTrack: z
          .boolean()
          .optional()
          .describe('action=set 时设为 true 则当前曲目播放完毕后自动暂停'),
        fadeOut: z
          .boolean()
          .optional()
          .describe('暂停前是否先柔和渐弱音量，默认 true')
      }),
      run: async (input, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'player_sleep_timer',
          input,
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary || '已更新睡眠定时器'
        }
      }
    },

    {
      name: 'player_history_list',
      title: '查看或清空最近播放历史',
      description: '读取用户最近听过的历史歌曲记录并分配 trackKey (action="list"，默认)，或清空最近播放历史(action="clear")。',
      category: 'player',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['action?', 'limit?'],
      inputSchema: z.object({
        action: z.enum(['list', 'clear']).optional().describe('list 查看历史(默认) | clear 清空历史记录'),
        limit: z.number().int().min(1).max(80).optional().describe('读取最近 N 首，默认 25')
      }),
      run: async ({ action = 'list', limit = 25 }, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'player_history_list',
          { action, limit },
          abortSignal
        )
        if (action === 'clear') {
          return {
            llmOutput: res.result,
            summary: res.summary || '已清空最近播放历史'
          }
        }
        const data = (res.result ?? {}) as any
        const rawSongs = Array.isArray(data.songs) ? data.songs : []
        const registered = trackVault.registerMany(rawSongs)
        return {
          llmOutput: {
            totalHistory: data.total ?? rawSongs.length,
            tracks: registered.llmRecords
          },
          summary: `最近播放历史共 ${data.total ?? rawSongs.length} 首歌曲`,
          tracks: registered.previews.slice(0, 6)
        }
      }
    },

    // ==================== 3. Playback Queue (播放列表全量操控) ====================
    {
      name: 'queue_get_state',
      title: '读取当前播放列表',
      description: '分页读取当前播放列表（队列）内的歌曲与当前播放位置，返回 trackKey 支持大播放列表检视。',
      category: 'queue',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['offset?', 'limit?'],
      inputSchema: z.object({
        offset: z.number().int().min(0).optional().describe('起始偏移，默认 0'),
        limit: z.number().int().min(1).max(120).optional().describe('返回条数，默认 40，最大 120')
      }),
      run: async ({ offset = 0, limit = 40 }, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'queue_get_state',
          { offset, limit },
          abortSignal
        )
        const data = (res.result ?? {}) as any
        const rawSongs = Array.isArray(data.songs) ? data.songs : []
        const registered = trackVault.registerMany(rawSongs)
        return {
          llmOutput: {
            total: data.total ?? rawSongs.length,
            currentIndex: data.currentIndex ?? -1,
            offset,
            hasMore: offset + rawSongs.length < (data.total ?? rawSongs.length),
            items: registered.llmRecords
          },
          summary: `当前播放列表共 ${data.total ?? rawSongs.length} 首歌曲`,
          tracks: registered.previews.slice(0, 6)
        }
      }
    },

    {
      name: 'queue_replace_and_play',
      title: '替换播放队列并开播',
      description:
        '用 trackKeys 或本地歌单(fromPlaylistId，支持歌单 ID/名称/"我的喜欢")整体替换当前播放队列并立即开播。组新歌单开播或播放整张本地歌单首选此工具；在「一起听」房间内不可用。',
      category: 'queue',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['trackKeys?', 'fromPlaylistId?', 'shuffle?', 'startIndex?'],
      inputSchema: z.object({
        trackKeys: z
          .array(z.string())
          .max(300)
          .optional()
          .describe('与 fromPlaylistId 二选一：真实 trackKey 数组'),
        fromPlaylistId: z
          .string()
          .optional()
          .describe('与 trackKeys 二选一：本地歌单 ID、名称或 "我的喜欢"（整单直载，无需先拉曲目）'),
        shuffle: z.boolean().optional().describe('替换后是否随机打乱，默认 false'),
        startIndex: z.number().int().min(0).optional().describe('起始播放索引，默认 0')
      }),
      run: async ({ trackKeys, fromPlaylistId, shuffle = false, startIndex = 0 }, { abortSignal }) => {
        let songs: any[] | undefined
        if (trackKeys?.length) {
          const resolved = trackVault.resolveMany(trackKeys)
          if (!resolved.songs.length) {
            throw new Error('传入的 trackKeys 均无效或已过期，请先搜索曲目')
          }
          songs = resolved.songs
        } else if (!fromPlaylistId) {
          throw new Error('请提供 trackKeys 或 fromPlaylistId 以替换播放列表')
        }

        const res = await requireCallbacks().invokeRendererTool(
          'queue_replace_and_play',
          { songs, fromPlaylistId, shuffle, startIndex },
          abortSignal
        )
        const previews = songs ? songs.slice(0, 6).map((s) => trackVault.register(s).preview) : res.tracks
        return {
          llmOutput: res.result,
          summary: res.summary || '已替换播放列表并开始播放',
          tracks: previews
        }
      }
    },

    {
      name: 'queue_add_tracks',
      title: '追加或插队至播放队列',
      description:
        '不打断当前播放，将 trackKeys 或本地歌单(fromPlaylistId)插入下一首(position="next")或追加到队尾(position="end")。在「一起听」房间内不可用。',
      category: 'queue',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['trackKeys?', 'fromPlaylistId?', 'position?'],
      inputSchema: z.object({
        trackKeys: z.array(z.string()).max(250).optional().describe('真实 trackKey 数组'),
        fromPlaylistId: z.string().optional().describe('本地歌单 ID、名称或 "我的喜欢"'),
        position: z
          .enum(['next', 'end'])
          .optional()
          .describe('next 排至下一首 | end 追加至末尾(默认)')
      }),
      run: async ({ trackKeys, fromPlaylistId, position = 'end' }, { abortSignal }) => {
        let songs: any[] | undefined
        if (trackKeys?.length) {
          const resolved = trackVault.resolveMany(trackKeys)
          if (!resolved.songs.length) throw new Error('未找到有效的曲目 trackKey')
          songs = resolved.songs
        } else if (!fromPlaylistId) {
          throw new Error('请传入 trackKeys 或 fromPlaylistId')
        }
        const res = await requireCallbacks().invokeRendererTool(
          'queue_add_tracks',
          { songs, fromPlaylistId, position },
          abortSignal
        )
        const previews = songs ? songs.slice(0, 6).map((s) => trackVault.register(s).preview) : undefined
        return {
          llmOutput: res.result,
          summary: res.summary,
          tracks: previews
        }
      }
    },

    {
      name: 'queue_manage',
      title: '编排与清洗播放列表',
      description:
        '对当前播放列表执行高级编排：随机洗牌(shuffle)、自动去重(deduplicate)、将队列内指定曲目置顶到下一首(moveToNext)、只保留当前播放曲目清空其余(keepCurrentOnly)、反转顺序(reverse)。',
      category: 'queue',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['operation', 'trackKeys?'],
      inputSchema: z.object({
        operation: z
          .enum(['shuffle', 'deduplicate', 'moveToNext', 'keepCurrentOnly', 'reverse'])
          .describe('队列编排操作类型'),
        trackKeys: z
          .array(z.string())
          .optional()
          .describe('当 operation 为 moveToNext 时，要提至下一首的曲目 trackKeys')
      }),
      run: async ({ operation, trackKeys }, { abortSignal }) => {
        const songs = trackKeys?.length ? trackVault.resolveMany(trackKeys).songs : undefined
        const res = await requireCallbacks().invokeRendererTool(
          'queue_manage',
          { operation, songs },
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    {
      name: 'queue_remove_tracks',
      title: '从播放列表移除歌曲',
      description: '从当前播放列表中移除指定的 trackKeys 曲目。',
      category: 'queue',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['trackKeys'],
      inputSchema: z.object({
        trackKeys: z.array(z.string()).min(1).max(200).describe('要移除的曲目 trackKey 数组')
      }),
      run: async ({ trackKeys }, { abortSignal }) => {
        const { songs } = trackVault.resolveMany(trackKeys)
        if (!songs.length) throw new Error('未找到要移除的有效曲目 trackKey')
        const res = await requireCallbacks().invokeRendererTool(
          'queue_remove_tracks',
          { songs },
          abortSignal
        )
        return {
          llmOutput: res.result ?? { removed: songs.length },
          summary: res.summary || `已从播放列表移除 ${songs.length} 首歌曲`
        }
      }
    },

    {
      name: 'queue_clear',
      title: '清空播放列表',
      description: '清空当前播放列表中的所有歌曲并暂停播放。',
      category: 'queue',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: [],
      inputSchema: z.object({}),
      run: async (_, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool('queue_clear', {}, abortSignal)
        return {
          llmOutput: res.result ?? { cleared: true },
          summary: res.summary || '已清空当前播放列表'
        }
      }
    },

    // ==================== 4. High-Concurrency Search, Discovery, Playlists, Charts & Lyrics ====================
    {
      name: 'music_get_sources',
      title: '查询可用音乐源',
      description: '查看当前激活的音乐源、所有已启用插件提供的音乐源及各音源支持的最高音质。',
      category: 'search',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: [],
      inputSchema: z.object({}),
      run: async (_, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool('music_get_sources', {}, abortSignal)
        return {
          llmOutput: res.result,
          summary: res.summary || '已获取音乐源状态'
        }
      }
    },

    {
      name: 'music_switch_source',
      title: '切换默认音乐源',
      description:
        '切换软件全局激活的在线音乐源（具体可选音源完全由当前已启用插件提供，可传插件声明的音源 ID 或音源显示名称）。',
      category: 'search',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['sourceId'],
      inputSchema: z.object({
        sourceId: z
          .string()
          .min(1)
          .describe('目标音源 ID 或音源名称（以实时快照或 music_get_sources 返回的已启用插件音源为准）')
      }),
      run: async ({ sourceId }, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'music_switch_source',
          { sourceId },
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary || `已切换音源至 ${sourceId}`
        }
      }
    },

    {
      name: 'music_batch_search',
      title: '并发批量搜歌',
      description:
        '并行解析 1~50 首 { title, artist } 为真实 trackKey（默认优先原唱版本，主音源未命中时自动跨已启用插件音源与本地曲库兜底）。推荐/组建 3 首及以上曲目时优先调用此工具，避免循环调用 music_search。',
      category: 'search',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['queries', 'preferredSource?', 'preferOriginal?'],
      inputSchema: z.object({
        queries: z
          .array(
            z.object({
              title: z.string().min(1).describe('曲目名'),
              artist: z.string().optional().describe('歌手名（填写可显著提升匹配准确度）')
            })
          )
          .min(1)
          .max(50)
          .describe('目标歌曲列表(1~50首)'),
        preferredSource: z
          .string()
          .optional()
          .describe('可选：优先使用的已启用插件音源 ID；省略则使用当前激活音源'),
        preferOriginal: z
          .boolean()
          .optional()
          .describe('是否降权伴奏/DJ/铃声版，默认 true')
      }),
      run: async ({ queries, preferredSource, preferOriginal = true }, { abortSignal }) => {
        const enabledSources = collectEnabledOnlineSources()
        let candidateSources: string[] = []
        if (enabledSources.length > 0) {
          const primary = resolveOnlineSource(preferredSource).id
          const fallbackSources = enabledSources.filter((s) => s !== primary)
          candidateSources = [primary, ...fallbackSources.slice(0, 3)]
        }
        const localAll = localMusicIndexService.getAllSongs()
        if (!candidateSources.length && !localAll.length) {
          throw new Error(
            '当前尚未启用任何在线音源插件且本地曲库为空，请引导用户在「设置 -> 插件管理 / 插件市场」安装启用音源插件。'
          )
        }
        const limiter = pLimit(5)

        const matchedItems: Array<{
          requested: string
          track: Record<string, unknown>
          preview: AgentTrackPreview
        }> = []
        const unmatched: string[] = []

        await Promise.all(
          queries.map((q: { title: string; artist?: string }) =>
            limiter(async () => {
              if (abortSignal?.aborted) return
              const label = q.artist ? `${q.title} - ${q.artist}` : q.title
              const keyword = q.artist ? `${q.title} ${q.artist}` : q.title
              let bestSong: any = null

              for (const src of candidateSources) {
                try {
                  const res = await musicSdkMain(src).search({ keyword, page: 1, limit: 8 })
                  const list = Array.isArray(res?.list) ? res.list : []
                  if (!list.length) continue
                  const ranked = [...list].sort(
                    (a, b) =>
                      scoreCandidateTrack(b, q.title, q.artist, preferOriginal) -
                      scoreCandidateTrack(a, q.title, q.artist, preferOriginal)
                  )
                  bestSong = ranked[0]
                  break
                } catch {
                  // Try next fallback source
                }
              }

              // Fallback to local music library if online sources missed
              if (!bestSong && localAll.length > 0) {
                const wantT = q.title.toLowerCase()
                const wantA = (q.artist || '').toLowerCase()
                bestSong = localAll.find(
                  (item) =>
                    item.name.toLowerCase().includes(wantT) &&
                    (!wantA || item.singer.toLowerCase().includes(wantA))
                )
              }

              if (bestSong) {
                const reg = trackVault.register(bestSong)
                matchedItems.push({
                  requested: label,
                  track: reg.llmRecord,
                  preview: reg.preview
                })
              } else {
                unmatched.push(label)
              }
            })
          )
        )

        return {
          llmOutput: {
            requestedCount: queries.length,
            matchedCount: matchedItems.length,
            trackKeys: matchedItems.map((m) => m.track.trackKey),
            tracks: matchedItems.map((m) => m.track),
            ...(unmatched.length ? { unmatched } : {})
          },
          summary: `批量检索完成：成功匹配 ${matchedItems.length}/${queries.length} 首真实曲目`,
          tracks: matchedItems.slice(0, 8).map((m) => m.preview)
        }
      }
    },

    {
      name: 'music_search',
      title: '单关键词多版本搜歌',
      description:
        '在单一插件音源中检索关键词并返回多个候选版本 trackKey。仅用于单曲挑版本或按歌手/关键词浏览；批量组歌单请改用 music_batch_search。',
      category: 'search',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['keyword', 'source?', 'limit?', 'page?'],
      inputSchema: z.object({
        keyword: z.string().min(1).describe('搜索关键词（建议“歌名 歌手”格式）'),
        source: z
          .string()
          .optional()
          .describe('可选：指定已启用插件提供的音源 ID（不传则使用当前激活音源；若传入不可用音源会自动降级到可用插件音源）'),
        limit: z.number().int().min(1).max(40).optional().describe('返回条数，默认 12'),
        page: z.number().int().min(1).max(20).optional().describe('页码，默认 1')
      }),
      run: async ({ keyword, source, limit = 12, page = 1 }) => {
        const resolved = resolveOnlineSource(source)
        const result = await musicSdkMain(resolved.id).search({ keyword, page, limit })
        const rawList = Array.isArray(result?.list) ? result.list.slice(0, limit) : []
        const registered = trackVault.registerMany(rawList)
        return {
          llmOutput: {
            source: resolved.id,
            sourceName: resolved.name,
            ...(resolved.fallbackFrom ? { fallbackFromUnavailableSource: resolved.fallbackFrom } : {}),
            keyword,
            total: result?.total ?? rawList.length,
            tracks: registered.llmRecords
          },
          summary:
            rawList.length > 0
              ? `在「${resolved.name}」搜到 ${rawList.length} 首「${keyword}」相关歌曲`
              : `在「${resolved.name}」未搜到「${keyword}」，可尝试其它音源`,
          tracks: registered.previews.slice(0, 6)
        }
      }
    },

    {
      name: 'music_search_playlists',
      title: '搜索在线平台歌单',
      description:
        '在插件音源中按主题关键词检索在线平台歌单列表（返回 onlinePlaylistId，后续调 music_get_playlist_detail 提取曲目）。',
      category: 'search',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['keyword', 'source?', 'limit?'],
      inputSchema: z.object({
        keyword: z.string().min(1).describe('歌单主题关键词，如“City Pop”、“后摇”、“自习纯音乐”'),
        source: z.string().optional().describe('音源 ID'),
        limit: z.number().int().min(1).max(25).optional().describe('返回条数，默认 10')
      }),
      run: async ({ keyword, source, limit = 10 }) => {
        const resolved = resolveOnlineSource(source)
        const res = await musicSdkMain(resolved.id).searchPlaylist({ keyword, page: 1, limit })
        const list = Array.isArray(res?.list) ? res.list.slice(0, limit) : []
        return {
          llmOutput: {
            source: resolved.id,
            sourceName: resolved.name,
            ...(resolved.fallbackFrom ? { fallbackFromUnavailableSource: resolved.fallbackFrom } : {}),
            playlists: list.map((pl: any) => ({
              id: String(pl.id),
              name: pl.name,
              author: pl.author || '',
              trackCount: pl.total || 0,
              description: String(pl.desc || '').slice(0, 140),
              source: pl.source || resolved.id
            }))
          },
          summary: `在「${resolved.name}」找到 ${list.length} 个「${keyword}」相关在线歌单`
        }
      }
    },

    {
      name: 'music_get_playlist_detail',
      title: '提取在线歌单曲目',
      description:
        '分页读取指定 onlinePlaylistId（省略时自动读取用户当前界面正在浏览的在线平台歌单）内的歌曲并分配真实 trackKey（读取本地歌单请改用 playlist_get_songs）。',
      category: 'search',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['onlinePlaylistId?', 'source?', 'page?', 'limit?'],
      inputSchema: z.object({
        onlinePlaylistId: z
          .string()
          .optional()
          .describe('在线歌单 ID；若用户正在浏览某个在线平台歌单页面可省略自动取当前页面歌单'),
        source: z.string().optional().describe('音源 ID（省略时优先取当前浏览歌单的 source 或当前激活音源）'),
        page: z.number().int().min(1).max(30).optional().describe('页码，默认 1'),
        limit: z.number().int().min(1).max(80).optional().describe('截取条数，默认 40')
      }),
      run: async ({ onlinePlaylistId, source, page = 1, limit = 40 }) => {
        const opened = callbacks?.getLiveContext()?.activeView?.openedCollection
        const targetId =
          onlinePlaylistId?.trim() ||
          (opened?.kind === 'online_playlist' ? opened.id : '')
        if (!targetId) {
          throw new Error('请提供 onlinePlaylistId（当前界面未打开在线平台歌单）')
        }
        const preferredSrc =
          source?.trim() ||
          (opened?.id === targetId && opened?.source ? opened.source : undefined)
        const resolved = resolveOnlineSource(preferredSrc)
        const detail = await musicSdkMain(resolved.id).getPlaylistDetail({
          id: targetId,
          page
        })
        const list = Array.isArray(detail?.list) ? detail.list.slice(0, limit) : []
        const registered = trackVault.registerMany(list)
        const plName = detail?.info?.name || (opened?.id === targetId ? opened?.title : '') || ''
        return {
          llmOutput: {
            source: resolved.id,
            sourceName: resolved.name,
            onlinePlaylistId: targetId,
            name: plName,
            description: String(detail?.info?.desc || opened?.description || '').slice(0, 300),
            total: detail?.total ?? opened?.total ?? list.length,
            page,
            trackKeys: registered.trackKeys,
            tracks: registered.llmRecords
          },
          summary: `已提取「${resolved.name}」在线歌单「${plName || targetId}」第 ${page} 页共 ${list.length} 首歌曲`,
          tracks: registered.previews.slice(0, 6)
        }
      }
    },

    {
      name: 'music_get_leaderboards',
      title: '浏览各大音乐排行榜',
      description: '获取指定或当前音源的热歌榜、新歌榜、飙升榜、原创榜等榜单目录。',
      category: 'search',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['source?'],
      inputSchema: z.object({
        source: z.string().optional().describe('音源 ID')
      }),
      run: async ({ source }) => {
        const resolved = resolveOnlineSource(source)
        const boards = await musicSdkMain(resolved.id).getLeaderboards()
        const list = Array.isArray(boards) ? boards.slice(0, 35) : []
        return {
          llmOutput: {
            source: resolved.id,
            sourceName: resolved.name,
            ...(resolved.fallbackFrom ? { fallbackFromUnavailableSource: resolved.fallbackFrom } : {}),
            boards: list.map((b: any) => ({
              id: b.id || b.board_id,
              name: b.name,
              updateFrequency: b.update_frequency,
              source: b.source || resolved.id
            }))
          },
          summary: `获取到「${resolved.name}」的 ${list.length} 个排行榜`
        }
      }
    },

    {
      name: 'music_get_leaderboard_tracks',
      title: '读取排行榜内歌曲',
      description: '获取指定排行榜（或省略 boardId 自动读取当前页面正在浏览的排行榜）内的上榜曲目（返回 trackKey，最多 60 首）。',
      category: 'search',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['boardId?', 'source?', 'limit?'],
      inputSchema: z.object({
        boardId: z.string().optional().describe('排行榜 ID；正在浏览排行榜详情页时可省略'),
        source: z.string().optional().describe('音源 ID'),
        limit: z.number().int().min(1).max(60).optional().describe('截取前 N 首，默认 25')
      }),
      run: async ({ boardId, source, limit = 25 }) => {
        const opened = callbacks?.getLiveContext()?.activeView?.openedCollection
        const targetId =
          boardId?.trim() || (opened?.kind === 'online_leaderboard' ? opened.id : '')
        if (!targetId) {
          throw new Error('请提供排行榜 boardId（当前界面未打开排行榜）')
        }
        const preferredSrc =
          source?.trim() || (opened?.id === targetId && opened?.source ? opened.source : undefined)
        const resolved = resolveOnlineSource(preferredSrc)
        const detail = await musicSdkMain(resolved.id).getLeaderboardDetail({
          id: targetId,
          page: 1
        })
        const list = Array.isArray(detail?.list) ? detail.list.slice(0, limit) : []
        const registered = trackVault.registerMany(list)
        const bName = detail?.info?.name || (opened?.id === targetId ? opened?.title : '') || targetId
        return {
          llmOutput: {
            source: resolved.id,
            sourceName: resolved.name,
            boardId: targetId,
            boardName: bName,
            trackKeys: registered.trackKeys,
            tracks: registered.llmRecords
          },
          summary: `已加载「${resolved.name}」榜单「${bName}」前 ${list.length} 首歌曲`,
          tracks: registered.previews.slice(0, 6)
        }
      }
    },

    {
      name: 'music_get_lyrics',
      title: '读取歌曲歌词',
      description:
        '读取当前曲目或指定曲目的歌词与翻译。用户说“这首歌”时直接省略 trackKey，一次即可读取播放器已加载的歌词，缺失时会尝试从该曲目的音源获取。只看或解读歌词时用此工具即可。',
      category: 'search',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['trackKey?'],
      inputSchema: z.object({
        trackKey: z.string().optional().describe('曲目 trackKey；不传则自动读取当前正在播放的歌曲')
      }),
      run: async ({ trackKey }, { abortSignal }) => {
        let song = trackKey === undefined ? null : trackVault.resolve(trackKey)
        let text = ''
        if (trackKey === undefined) {
          const current = await requireCallbacks().invokeRendererTool(
            'music_get_current_lyrics',
            {},
            abortSignal
          )
          const snapshot = current.result as
            | { rawSong: ReturnType<typeof trackVault.resolve>; crlyric?: LyricDocument }
            | undefined
          song = snapshot?.rawSong ?? null
          text = extractLyricText(snapshot?.crlyric)
        }
        if (!song) {
          throw new Error(trackKey === undefined ? '当前播放器没有曲目' : '未找到指定的曲目')
        }
        if (!text) {
          const targetSource = String(song.source || resolveOnlineSource().id)
          const lyricData = await musicSdkMain(targetSource).getLyric({ songInfo: song })
          text = extractLyricText(lyricData)
        }
        return {
          llmOutput: {
            song: `${song.name} - ${song.singer}`,
            album: song.albumName || '',
            hasLyrics: Boolean(text.trim()),
            lyrics: text || '暂无歌词内容'
          },
          summary: text
            ? `已获取《${song.name}》真实歌词（${text.split('\n').length} 行）`
            : `《${song.name}》暂无可用歌词`
        }
      }
    },

    {
      name: 'music_get_comments',
      title: '读取歌曲评论',
      description:
        '拉取指定 trackKey 或当前播放曲目（省略 trackKey 时）的热门评论(sort="hot")或最新评论(sort="latest")。',
      category: 'search',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['trackKey?', 'sort?', 'limit?'],
      inputSchema: z.object({
        trackKey: z.string().optional().describe('目标曲目 trackKey，不传取当前播放歌曲'),
        sort: z.enum(['hot', 'latest']).optional().describe('hot 热门评论（默认），latest 最新评论'),
        limit: z.number().int().min(1).max(30).optional().describe('评论条数，默认 12')
      }),
      run: async ({ trackKey, sort = 'hot', limit = 12 }, { abortSignal }) => {
        let song = trackKey ? trackVault.resolve(trackKey) : null
        if (!song) {
          const stateRes = await requireCallbacks().invokeRendererTool(
            'player_get_state',
            {},
            abortSignal
          )
          song = (stateRes.result as any)?.rawSong
        }
        if (!song) throw new Error('当前没有正在播放的歌曲，且未指定有效 trackKey')
        const targetSource = String(song.source || resolveOnlineSource().id)
        const sdk = musicSdkMain(targetSource)
        const res =
          sort === 'latest'
            ? await sdk.getComment({ songInfo: song, page: 1, limit })
            : await sdk.getHotComment({ songInfo: song, page: 1, limit })
        const comments = Array.isArray(res?.comments)
          ? res.comments.slice(0, limit).map((c: any) => ({
              user: c.userName || c.nick || '听众',
              likedCount: c.likedCount ?? 0,
              location: c.location || undefined,
              time: c.timeStr || undefined,
              content: String(c.text || c.content || '').slice(0, 500)
            }))
          : []
        return {
          llmOutput: {
            song: `${song.name} - ${song.singer}`,
            total: res?.total ?? comments.length,
            sort,
            comments
          },
          summary:
            comments.length > 0
              ? `获取到《${song.name}》的 ${comments.length} 条${sort === 'hot' ? '热门' : '最新'}乐评`
              : `当前音源暂无《${song.name}》评论数据`
        }
      }
    },

    // ==================== 5. Playlists, Large-Playlist Organizer & Cloud Sync ====================
    {
      name: 'playlist_list',
      title: '列出我的本地歌单',
      description: '获取用户全部本地歌单列表（含歌单 ID、名称、简介、曲目总数及“我的喜欢”标记）。',
      category: 'playlist',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: [],
      inputSchema: z.object({}),
      run: async (_, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool('playlist_list', {}, abortSignal)
        return {
          llmOutput: res.result,
          summary: res.summary || '已读取本地歌单列表'
        }
      }
    },

    {
      name: 'playlist_get_songs',
      title: '读取本地歌单曲目与分布',
      description:
        '分页读取本地歌单曲目（返回 trackKeys）及整单高频歌手与音源统计。playlistId 支持本地歌单 ID、名称或 "我的喜欢"（若用户在浏览本地歌单可省略；读取在线平台歌单请用 music_get_playlist_detail）。',
      category: 'playlist',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['playlistId?', 'offset?', 'limit?'],
      inputSchema: z.object({
        playlistId: z
          .string()
          .optional()
          .describe('本地歌单 ID、名称或 "我的喜欢"；正在浏览本地歌单详情页时可省略'),
        offset: z.number().int().min(0).optional().describe('分页起始位置，默认 0'),
        limit: z.number().int().min(1).max(150).optional().describe('单页读取数量，默认 60，最大 150')
      }),
      run: async ({ playlistId, offset = 0, limit = 60 }, { abortSignal }) => {
        const opened = callbacks?.getLiveContext()?.activeView?.openedCollection
        const targetId =
          playlistId?.trim() ||
          (opened?.kind === 'local_playlist' || opened?.kind === 'online_playlist' ? opened.id : '')
        if (!targetId) {
          throw new Error('请指定本地歌单 ID 或名称（当前界面未打开歌单）')
        }

        // Transparent self-healing fallback: if the user is viewing an ONLINE playlist and the LLM
        // accidentally called `playlist_get_songs` instead of `music_get_playlist_detail`, route seamlessly!
        if (opened?.kind === 'online_playlist' && (targetId === opened.id || targetId === opened.title)) {
          const resolved = resolveOnlineSource(opened.source)
          const page = Math.floor(offset / Math.max(1, limit)) + 1
          const detail = await musicSdkMain(resolved.id).getPlaylistDetail({
            id: opened.id,
            page
          })
          const list = Array.isArray(detail?.list) ? detail.list.slice(0, limit) : []
          const registered = trackVault.registerMany(list)
          const plName = detail?.info?.name || opened.title || opened.id
          return {
            llmOutput: {
              kind: 'online_playlist',
              source: resolved.id,
              sourceName: resolved.name,
              onlinePlaylistId: opened.id,
              playlistName: plName,
              description: String(detail?.info?.desc || opened.description || '').slice(0, 300),
              total: detail?.total ?? opened.total ?? list.length,
              trackKeys: registered.trackKeys,
              tracks: registered.llmRecords
            },
            summary: `已读取当前浏览的「${resolved.name}」在线歌单「${plName}」共 ${list.length} 首歌曲`,
            tracks: registered.previews.slice(0, 6)
          }
        }

        const res = await requireCallbacks().invokeRendererTool(
          'playlist_get_songs',
          { playlistId: targetId, offset, limit },
          abortSignal
        )
        const data = (res.result ?? {}) as any
        const rawSongs = Array.isArray(data.songs) ? data.songs : []
        const registered = trackVault.registerMany(rawSongs)
        return {
          llmOutput: {
            playlistId: data.playlistId || targetId,
            playlistName: data.playlistName,
            description: data.description,
            total: data.total ?? rawSongs.length,
            offset,
            hasMore: offset + rawSongs.length < (data.total ?? rawSongs.length),
            stats: data.stats,
            trackKeys: registered.trackKeys,
            tracks: registered.llmRecords
          },
          summary: `已读取歌单「${data.playlistName || targetId}」（总计 ${data.total ?? rawSongs.length} 首）`,
          tracks: registered.previews.slice(0, 6)
        }
      }
    },

    {
      name: 'playlist_create',
      title: '新建本地歌单',
      description: '创建一个新的本地歌单，返回新歌单的 playlistId。',
      category: 'playlist',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['name', 'description?'],
      inputSchema: z.object({
        name: z.string().min(1).max(80).describe('歌单名称'),
        description: z.string().max(400).optional().describe('歌单简介文案')
      }),
      run: async ({ name, description = '' }, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'playlist_create',
          { name, description },
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary || `已创建歌单「${name}」`
        }
      }
    },

    {
      name: 'playlist_edit_meta',
      title: '修改歌单名称与简介',
      description: '重命名本地歌单或为歌单撰写/更新一段好听的简介文案。',
      category: 'playlist',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['playlistId', 'name?', 'description?'],
      inputSchema: z.object({
        playlistId: z.string().min(1).describe('歌单 ID'),
        name: z.string().min(1).max(80).optional().describe('新歌单名称'),
        description: z.string().max(500).optional().describe('新歌单简介')
      }),
      run: async (input, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'playlist_edit_meta',
          input,
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary || '已更新歌单信息'
        }
      }
    },

    {
      name: 'playlist_add_tracks',
      title: '批量添加歌曲到歌单',
      description:
        '将 1~300 首真实曲目（trackKeys）或当前正在播放的歌曲一次性写入目标本地歌单（自动去重，playlistId 支持歌单 ID、歌单名称或 "我的喜欢"）。',
      category: 'playlist',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['playlistId', 'trackKeys?'],
      inputSchema: z.object({
        playlistId: z
          .string()
          .min(1)
          .describe('目标本地歌单 ID（也支持直接传本地歌单名称或 "我的喜欢"）'),
        trackKeys: z
          .array(z.string())
          .max(300)
          .optional()
          .describe('真实曲目 trackKey 数组；不传或为空时默认将当前正在播放的歌曲加入该歌单')
      }),
      run: async ({ playlistId, trackKeys }, { abortSignal }) => {
        let songs: any[] | undefined
        let missing: string[] = []
        if (trackKeys?.length) {
          const resolved = trackVault.resolveMany(trackKeys)
          songs = resolved.songs
          missing = resolved.missing
          if (!songs.length) throw new Error(`未找到可添加的有效曲目 (${missing.join(', ')})`)
        }
        const res = await requireCallbacks().invokeRendererTool(
          'playlist_add_tracks',
          { playlistId, songs },
          abortSignal
        )
        const previews = songs ? songs.slice(0, 6).map((s) => trackVault.register(s).preview) : res.tracks
        return {
          llmOutput: {
            ...(res.result as object),
            ...(missing.length ? { skippedMissingKeys: missing } : {})
          },
          summary: res.summary || '已向歌单添加歌曲',
          tracks: previews
        }
      }
    },

    {
      name: 'playlist_remove_tracks',
      title: '从歌单批量移除歌曲',
      description: '从本地歌单中移除指定的 trackKeys 歌曲。',
      category: 'playlist',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['playlistId', 'trackKeys'],
      inputSchema: z.object({
        playlistId: z.string().min(1).describe('目标歌单 ID'),
        trackKeys: z.array(z.string()).min(1).max(300).describe('要移除的曲目 trackKey 数组')
      }),
      run: async ({ playlistId, trackKeys }, { abortSignal }) => {
        const { songs } = trackVault.resolveMany(trackKeys)
        if (!songs.length) throw new Error('未找到有效的曲目 trackKey')
        const res = await requireCallbacks().invokeRendererTool(
          'playlist_remove_tracks',
          { playlistId, songs },
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary || `已从歌单移除 ${songs.length} 首歌曲`
        }
      }
    },

    {
      name: 'playlist_organize',
      title: '本地大歌单批处理',
      description:
        '底层原子处理本地歌单，无需传曲目列表：saveCurrentQueue(当前播放队列存为歌单)、deduplicate(去重)、mergePlaylists(多歌单合并去重)、sortTracks(按 artist|title|album|source 排序)、exportFile(导出 cmpl|cpl 文件)。',
      category: 'playlist',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['operation', 'playlistId?', 'newPlaylistName?', 'sourcePlaylistIds?', 'sortBy?'],
      inputSchema: z.object({
        operation: z
          .enum(['saveCurrentQueue', 'deduplicate', 'mergePlaylists', 'sortTracks', 'exportFile'])
          .describe('批处理动作'),
        playlistId: z
          .string()
          .optional()
          .describe('目标本地歌单 ID 或名称（saveCurrentQueue/mergePlaylists 省略则自动新建歌单）'),
        newPlaylistName: z
          .string()
          .optional()
          .describe('saveCurrentQueue 或 mergePlaylists 新建歌单时的名称'),
        description: z.string().optional().describe('新建歌单时的简介'),
        sourcePlaylistIds: z
          .array(z.string())
          .optional()
          .describe('operation=mergePlaylists 时的源本地歌单 ID/名称数组'),
        sortBy: z
          .enum(['artist', 'title', 'album', 'source'])
          .optional()
          .describe('operation=sortTracks 时的排序字段，默认 artist'),
        exportFormat: z.enum(['cmpl', 'cpl']).optional().describe('operation=exportFile 时的格式，默认 cmpl')
      }),
      run: async (input, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'playlist_organize',
          input,
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    {
      name: 'playlist_delete',
      title: '删除本地歌单',
      description: '永久删除指定的本地歌单（不可逆高危操作，需用户在对话卡片内确认）。',
      category: 'playlist',
      risk: 'destructive',
      defaultPolicy: 'confirm',
      source: 'builtin',
      parameterSummary: ['playlistId', 'playlistName?'],
      inputSchema: z.object({
        playlistId: z.string().min(1).describe('要删除的歌单 ID'),
        playlistName: z.string().optional().describe('歌单名称（供确认卡片清晰展示）')
      }),
      run: async ({ playlistId, playlistName }, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'playlist_delete',
          { playlistId, playlistName },
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary || `已删除歌单「${playlistName || playlistId}」`
        }
      }
    },

    {
      name: 'favorites_toggle',
      title: '添加或取消「我的喜欢」',
      description: '将当前正在播放的歌曲或一批指定 trackKeys 加入/移出「我的喜欢」（支持批量红心收藏）。',
      category: 'playlist',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['liked', 'trackKeys?'],
      inputSchema: z.object({
        liked: z.boolean().describe('true 加入我的喜欢，false 取消喜欢'),
        trackKeys: z
          .array(z.string())
          .optional()
          .describe('要收藏的曲目 trackKey 数组；若不传则默认操作当前正在播放的歌曲')
      }),
      run: async ({ liked, trackKeys }, { abortSignal }) => {
        const songs = trackKeys?.length ? trackVault.resolveMany(trackKeys).songs : undefined
        if (trackKeys?.length && !songs?.length) throw new Error('未找到有效的曲目 trackKeys')
        const res = await requireCallbacks().invokeRendererTool(
          'favorites_toggle',
          { liked, songs },
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    {
      name: 'cloud_playlist_manage',
      title: '云端歌单查看与同步',
      description: '需已登录澜音账号：查看云端同步歌单列表(list)、将本地歌单上传备份到云端(uploadLocal)、或将云端歌单拉取到本地(pullToLocal)。',
      category: 'playlist',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['action', 'localPlaylistId?', 'cloudPlaylistId?'],
      inputSchema: z.object({
        action: z.enum(['list', 'uploadLocal', 'pullToLocal']).describe('云歌单操作'),
        localPlaylistId: z.string().optional().describe('uploadLocal 时要上传的本地歌单 ID'),
        cloudPlaylistId: z.string().optional().describe('pullToLocal 时要下载到本地的云端歌单 ID')
      }),
      run: async (input, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'cloud_playlist_manage',
          input,
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    // ==================== 6. Social: Listen Together, Share & Community ====================
    {
      name: 'listen_together_manage',
      title: '一起听房间管理',
      description:
        '管理一起听实时同步房（createRoom/joinRoom/sendChat/requestTrack 需已登录）：createRoom 创建双人(intimate)或多人(group)房并自动复制口令到剪贴板；joinRoom 凭 6 位口令或邀请文本进房；leaveRoom 退房；status 查看状态；sendChat 发言；requestTrack 点歌。',
      category: 'social',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['action', 'mode?', 'roomName?', 'roomCodeOrText?', 'chatMessage?', 'trackKey?'],
      inputSchema: z.object({
        action: z
          .enum(['status', 'createRoom', 'joinRoom', 'leaveRoom', 'sendChat', 'requestTrack'])
          .describe('一起听操作类型'),
        mode: z
          .enum(['intimate', 'group'])
          .optional()
          .describe('createRoom 时的房间模式：intimate 双人私密听歌房，group 多人派对听歌房（默认 group）'),
        roomName: z.string().max(40).optional().describe('createRoom 时的自定义房间名称'),
        maxMembers: z
          .number()
          .int()
          .min(2)
          .max(50)
          .optional()
          .describe('group 多人房最大人数上限（2~50，默认 12）'),
        roomCodeOrText: z
          .string()
          .optional()
          .describe('joinRoom 时传入的 6 位房间口令或整段邀请分享文案'),
        chatMessage: z.string().max(500).optional().describe('sendChat 时发送到一起听房间的聊天文字'),
        trackKey: z.string().optional().describe('requestTrack 时要在房间点播的曲目 trackKey')
      }),
      run: async (input, { abortSignal }) => {
        const song = input.trackKey ? trackVault.resolve(input.trackKey) : undefined
        const res = await requireCallbacks().invokeRendererTool(
          'listen_together_manage',
          { ...input, song },
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    {
      name: 'share_create_link',
      title: '生成网页试听分享链接',
      description:
        '需已登录：为在线插件单曲(kind="song"，省略 trackKey 默认取当前播放曲目；不支持 source="local")或本地歌单(kind="playlist"，传 playlistId)生成 1~7 天有效网页分享链接并自动写入剪贴板。',
      category: 'social',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['kind?', 'trackKey?', 'playlistId?', 'ttlDays?'],
      inputSchema: z.object({
        kind: z
          .enum(['song', 'playlist'])
          .optional()
          .describe('分享类型：song 单曲分享（默认），playlist 歌单分享'),
        trackKey: z
          .string()
          .optional()
          .describe('kind=song 时的目标曲目 trackKey；不传则默认分享当前正在播放的歌曲'),
        playlistId: z.string().optional().describe('kind=playlist 时要分享的本地歌单 ID'),
        ttlDays: z.number().int().min(1).max(7).optional().describe('分享链接有效天数（1~7 天，默认 3 天）')
      }),
      run: async ({ kind = 'song', trackKey, playlistId, ttlDays = 3 }, { abortSignal }) => {
        const song = trackKey ? trackVault.resolve(trackKey) : undefined
        const res = await requireCallbacks().invokeRendererTool(
          'share_create_link',
          { kind, song, playlistId, ttlDays },
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    {
      name: 'community_browse',
      title: '浏览澜音音乐社区帖子与评论',
      description:
        '读取澜音社区的推荐/最新音乐动态帖子列表，或查看某篇帖子的详细内容与评论；帖子挂载的分享单曲会自动分配 trackKey 可直接播放。',
      category: 'social',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['action', 'sort?', 'postId?', 'page?'],
      inputSchema: z.object({
        action: z.enum(['listPosts', 'getPostDetail']).describe('listPosts 看帖子流，getPostDetail 看单帖详情与评论'),
        sort: z.enum(['recommend', 'latest']).optional().describe('帖子排序：recommend 推荐，latest 最新'),
        postId: z.string().optional().describe('getPostDetail 时的帖子 ID'),
        page: z.number().int().min(1).max(50).optional().describe('页码，默认 1')
      }),
      run: async (input, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'community_browse',
          input,
          abortSignal
        )
        const data = (res.result ?? {}) as any
        const attachedSongs: any[] = Array.isArray(data.extractedSongs) ? data.extractedSongs : []
        const registered = trackVault.registerMany(attachedSongs)
        if (Array.isArray(data.posts)) {
          let songCursor = 0
          for (const p of data.posts) {
            if (p.hasAttachedSong && registered.trackKeys[songCursor]) {
              p.attachedTrackKey = registered.trackKeys[songCursor++]
            }
          }
        } else if (data.post?.hasAttachedSong && registered.trackKeys[0]) {
          data.post.attachedTrackKey = registered.trackKeys[0]
        }
        delete data.extractedSongs
        return {
          llmOutput: data,
          summary: res.summary,
          tracks: registered.previews.slice(0, 5)
        }
      }
    },

    {
      name: 'community_publish_post',
      title: '发布社区动态',
      description:
        '需已登录：发布文本动态至澜音社区，可选挂载当前播放曲目(attachCurrentSong=true)、指定曲目(attachTrackKey)或本地歌单(attachPlaylistId)卡片。仅在用户明确要求发帖/发到社区时调用；仅要求写文案时请直接输出或调 clipboard_write。',
      category: 'social',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['content', 'attachCurrentSong?', 'attachTrackKey?', 'attachPlaylistId?'],
      inputSchema: z.object({
        content: z.string().min(1).max(5000).describe('要发布的社区文章或推歌正文内容'),
        attachCurrentSong: z.boolean().optional().describe('是否附带当前正在播放的歌曲卡片'),
        attachTrackKey: z.string().optional().describe('或附带指定 trackKey 歌曲卡片'),
        attachPlaylistId: z.string().optional().describe('或附带指定本地歌单 ID 卡片')
      }),
      run: async ({ content, attachCurrentSong, attachTrackKey, attachPlaylistId }, { abortSignal }) => {
        const song = attachTrackKey ? trackVault.resolve(attachTrackKey) : undefined
        const res = await requireCallbacks().invokeRendererTool(
          'community_publish_post',
          { content, attachCurrentSong, song, attachPlaylistId },
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    {
      name: 'community_interact',
      title: '社区帖子点赞或发表评论',
      description: '在澜音社区对指定帖子点赞/取消点赞(toggleLike)，或发表评论与回复(comment)。',
      category: 'social',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['action', 'postId', 'content?', 'parentCommentId?'],
      inputSchema: z.object({
        action: z.enum(['toggleLike', 'comment']).describe('互动动作'),
        postId: z.string().min(1).describe('目标帖子 ID'),
        content: z.string().max(1000).optional().describe('action=comment 时的评论正文'),
        parentCommentId: z.string().optional().describe('回复某条一级评论时的父评论 ID'),
        replyToUsername: z.string().optional().describe('被回复人的用户名')
      }),
      run: async (input, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'community_interact',
          input,
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    {
      name: 'notifications_manage',
      title: '消息通知中心管理',
      description:
        '需已登录：查询站内未读通知数(counts)、读取系统公告/点赞互动/评论回复消息列表(list)、展开右侧通知抽屉(openDrawer)或清理已读消息(clearRead)。',
      category: 'social',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['action', 'category?', 'limit?'],
      inputSchema: z.object({
        action: z
          .enum(['counts', 'list', 'openDrawer', 'clearRead'])
          .describe('counts 查未读数 | list 读通知列表 | openDrawer 打开通知抽屉 | clearRead 清理已读'),
        category: z
          .enum(['all', 'notice', 'interaction', 'comment'])
          .optional()
          .describe('action=list 时的分类：all 全部 | notice 官方公告 | interaction 点赞互动 | comment 评论回复'),
        limit: z.number().int().min(1).max(30).optional().describe('action=list 返回条数，默认 15')
      }),
      run: async (input, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'notifications_manage',
          input,
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    // ==================== 7. Audio DSP, Equalizer, Lyrics Sync, Devices & Karaoke ====================
    {
      name: 'audio_dsp_control',
      title: '控制均衡器与DSP音效',
      description:
        '实时查询(get)、调整(set)或重置(reset) WebAudio 10段均衡器(支持内置预设、自定义10段增益及另存为新预设)、低音增强(-12~12dB)、空间环绕(off|small|medium|large)、左右声道平衡(balance -1~1)、响度均衡(off|gentle|standard|strong)、切歌无感混音(seamlessAutoMix + automixMaxAnalyzeTime)及暂停渐隐过渡(pauseTransition)。',
      category: 'audio',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: [
        'action',
        'eqPreset?',
        'customGains?',
        'bassBoostGain?',
        'surroundMode?',
        'balance?',
        'loudnessMode?',
        'seamlessAutoMix?'
      ],
      inputSchema: z.object({
        action: z.enum(['get', 'set', 'reset']).describe('get 查看当前音效状态、set 实时调整音效、reset 恢复原声直通'),
        eqEnabled: z.boolean().optional().describe('是否启用 10 段均衡器'),
        eqPreset: z
          .string()
          .optional()
          .describe(
            '选择均衡器预设：Flat(原声) / Pop(流行) / Rock(摇滚) / Jazz(爵士) / Classical(古典) / Bass Boost(低音增强) / Vocal Boost(人声增强) / Treble Boost(高音增强)（也支持简写如 Pop、流行、人声、摇滚或用户保存的自定义预设名）'
          ),
        customGains: z
          .array(z.number().min(-12).max(12))
          .length(10)
          .optional()
          .describe('自定义 10 段均衡器增益数组（31Hz~16kHz 共 10 个 -12~12 的数值）'),
        savePresetName: z
          .string()
          .max(40)
          .optional()
          .describe('传 customGains 时可选：将该 10 段曲线另存为用户自定义 EQ 预设名称'),
        bassBoostGain: z
          .number()
          .min(-12)
          .max(12)
          .optional()
          .describe('低音增强增益（0 为关闭，正数为增强低频力度）'),
        surroundMode: z
          .enum(['off', 'small', 'medium', 'large'])
          .optional()
          .describe('3D 空间环绕声场：off 关闭 | small 小房间 | medium 中厅堂 | large 大教堂'),
        balance: z
          .number()
          .min(-1)
          .max(1)
          .optional()
          .describe('左右声道平衡（-1 纯左声道，0 居中平衡，1 纯右声道）'),
        loudnessMode: z
          .enum(['off', 'gentle', 'standard', 'strong'])
          .optional()
          .describe('跨曲目响度均衡强度（off 关闭 | gentle 轻度 | standard 标准 | strong 强力）'),
        seamlessAutoMix: z.boolean().optional().describe('是否开启 AutoMix 切歌无感交叉淡化混音'),
        automixMaxAnalyzeTime: z
          .number()
          .min(5)
          .max(60)
          .optional()
          .describe('AutoMix 每首歌最大节拍分析秒数'),
        pauseTransition: z.boolean().optional().describe('暂停/恢复播放时是否启用音量平滑渐隐过渡')
      }),
      run: async (input, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'audio_dsp_control',
          input,
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    {
      name: 'lyric_adjust_control',
      title: '全屏歌词、桌面悬浮歌词与偏移全控',
      description:
        '查询(action="get")或调整(action="set"，默认)：1) 单曲歌词时间轴偏移(offsetMs 毫秒：偏慢传正数提前，偏快传负数延后，0 重置，clearAllOffsets 清空历史偏移)与全文歌词复制面板(openCopyOverlay)；2) 全屏歌词字号(lyricFontSize/lyricFontRate/lyricFontWeight/lyricFontFamily)、罗马音(showRomanization)、背景虚化(blurLyric)、逐字跳动(jumpLyric)、沉浸染色(immersiveLyricColor)、跳转错开(seekLyricStagger)、Apple风格渲染(useAppleMusicStyle)、过滤作词作曲行(filterLyricMeta)、左侧封面显隐(showLeftPanel)与黑胶/方封样式(layoutMode)；3) 桌面悬浮歌词窗开关(desktopLyric)、锁定鼠标穿透(desktopLyricLocked)、直接移动桌面歌词到屏幕九宫格方位(desktopLyricScreenAnchor: top-left|top-center|top-right|center|bottom-left|bottom-center|bottom-right 或精确像素 desktopLyricX/Y/Width/Height，无需用户手动拖动！)及字号/颜色/单双行/逐字/翻译/对齐/背景遮罩全套样式。',
      category: 'audio',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: [
        'action?',
        'offsetMs?',
        'desktopLyric?',
        'desktopLyricLocked?',
        'desktopLyricScreenAnchor?',
        'lyricFontSize?',
        'showRomanization?',
        'blurLyric?',
        'jumpLyric?',
        'layoutMode?'
      ],
      inputSchema: z.object({
        action: z
          .enum(['get', 'set'])
          .optional()
          .describe('get 读取全屏歌词与桌面歌词当前完整状态（含屏幕坐标、是否开启、是否锁定、虚化/跳动/字号等）；set 修改配置（默认）'),
        offsetMs: z
          .number()
          .min(-10000)
          .max(10000)
          .optional()
          .describe('当前播放单曲歌词时间偏移毫秒数（正数提前，负数延后，0 重置）'),
        clearAllOffsets: z.boolean().optional().describe('设为 true 一键清空所有历史歌曲的歌词偏移缓存'),
        openCopyOverlay: z.boolean().optional().describe('打开或关闭全屏歌词多选复制浮层'),
        showRomanization: z.boolean().optional().describe('是否显示日韩外语歌词罗马音注音'),
        blurLyric: z.boolean().optional().describe('是否开启未唱行背景虚化模糊效果'),
        jumpLyric: z.boolean().optional().describe('是否开启弹簧引擎逐字跳动歌词动效'),
        immersiveLyricColor: z.boolean().optional().describe('是否开启随封面取色的沉浸色歌词'),
        seekLyricStagger: z.boolean().optional().describe('拖动进度条跳转时是否开启歌词逐行错开动效'),
        useAppleMusicStyle: z.boolean().optional().describe('是否启用 Apple Music 风格歌词组件渲染'),
        filterLyricMeta: z.boolean().optional().describe('是否过滤歌词开头的作词/作曲等制作信息行(下一首生效)'),
        showLeftPanel: z.boolean().optional().describe('全屏播放页是否显示左侧专辑封面面板（false 进入纯享居中歌词模式）'),
        layoutMode: z.enum(['cd', 'cover']).optional().describe('全屏播放页左侧样式：cd 拟真黑胶唱片 | cover 现代沉浸方封'),
        lyricFontSize: z.number().min(18).max(72).optional().describe('全屏播放页歌词字号（18~72，自动同步渲染倍率立即生效）'),
        lyricFontRate: z.number().min(0.2).max(2.0).optional().describe('全屏播放页歌词缩放倍率（0.2~2.0，默认 1.0）'),
        lyricFontWeight: z.number().min(100).max(900).optional().describe('全屏播放页歌词字重（100~900，默认 700）'),
        lyricFontFamily: z.string().max(120).optional().describe('歌词字体名称，如 "PingFangSC-Semibold" 或 "lyricfont"'),
        desktopLyric: z.boolean().optional().describe('开启(true)或关闭(false)独立置顶桌面悬浮歌词窗口'),
        desktopLyricLocked: z.boolean().optional().describe('锁定(true，开启鼠标点击穿透防误触)或解锁(false)桌面歌词窗口'),
        desktopLyricScreenAnchor: z
          .enum([
            'top-left',
            'top-center',
            'top-right',
            'center',
            'bottom-left',
            'bottom-center',
            'bottom-right'
          ])
          .optional()
          .describe(
            '直接将桌面悬浮歌词窗口移动到屏幕指定方位：top-left 左上角 | top-center 顶部居中 | top-right 右上角 | center 屏幕正中 | bottom-left 左下角 | bottom-center 底部居中 | bottom-right 右下角（即使处于锁定状态也可直接移动）'
          ),
        desktopLyricX: z.number().int().optional().describe('直接设置桌面悬浮歌词窗口屏幕横坐标 X (px)'),
        desktopLyricY: z.number().int().optional().describe('直接设置桌面悬浮歌词窗口屏幕纵坐标 Y (px)'),
        desktopLyricWidth: z.number().int().min(440).max(1600).optional().describe('设置桌面悬浮歌词窗口宽度 px (440~1600)'),
        desktopLyricHeight: z.number().int().min(120).max(300).optional().describe('设置桌面悬浮歌词窗口高度 px (120~300)'),
        desktopLyricFontSize: z.number().min(12).max(96).optional().describe('桌面悬浮歌词字号 px（12~96）'),
        desktopLyricColor: z.string().max(32).optional().describe('桌面悬浮歌词主颜色 HEX，如 "#73BCFC"'),
        desktopLyricDoubleLine: z.boolean().optional().describe('桌面悬浮歌词双行显示(true)或单行显示(false)'),
        desktopLyricShowYrc: z.boolean().optional().describe('桌面悬浮歌词是否启用逐字卡拉OK高亮'),
        desktopLyricShowTranslation: z.boolean().optional().describe('桌面悬浮歌词是否显示外语翻译行'),
        desktopLyricPosition: z
          .enum(['left', 'center', 'right', 'both'])
          .optional()
          .describe('桌面悬浮歌词窗口内部文字水平对齐：left 居左 | center 居中 | right 居右 | both 双行左右分布'),
        desktopLyricAnimation: z.boolean().optional().describe('桌面悬浮歌词是否启用平滑动画'),
        desktopLyricAlwaysShowInfo: z.boolean().optional().describe('桌面悬浮歌词是否常驻显示当前歌名与歌手'),
        desktopLyricBackgroundMask: z.boolean().optional().describe('桌面悬浮歌词是否开启文字半透明深色底衬遮罩')
      }),
      run: async (input, { abortSignal }) => {
        const { controlDesktopLyricFromMain, getDesktopLyricSnapshotFromMain } = await import(
          '../../events/lyric'
        )
        if (input.action === 'get') {
          const mainSnap = getDesktopLyricSnapshotFromMain()
          const rendererRes = await requireCallbacks()
            .invokeRendererTool('lyric_adjust_control', { action: 'get' }, abortSignal)
            .catch(() => ({ result: {}, summary: '' }))
          const rOut = (rendererRes.result || {}) as Record<string, any>
          return {
            llmOutput: {
              ...rOut,
              desktopLyric: mainSnap
            },
            summary: `桌面歌词：${mainSnap.open ? (mainSnap.locked ? '已开启并锁定' : '已开启') : '已关闭'}（位置 ${mainSnap.bounds.x}, ${mainSnap.bounds.y}）`
          }
        }

        // Execute Desktop Lyric window open/lock/style/bounds natively in Main Process (zero IPC lag)
        const mainRes = controlDesktopLyricFromMain(input)

        // Forward renderer-only fields (offsetMs, FullPlay font/visuals, copyOverlay) to Renderer
        const rendererKeys = [
          'offsetMs',
          'clearAllOffsets',
          'openCopyOverlay',
          'showRomanization',
          'blurLyric',
          'jumpLyric',
          'immersiveLyricColor',
          'seekLyricStagger',
          'useAppleMusicStyle',
          'filterLyricMeta',
          'showLeftPanel',
          'layoutMode',
          'lyricFontSize',
          'lyricFontRate',
          'lyricFontWeight',
          'lyricFontFamily'
        ]
        const rendererPayload: Record<string, unknown> = {}
        for (const k of rendererKeys) {
          if (input[k] !== undefined) rendererPayload[k] = input[k]
        }

        let rendererChanges: string[] = []
        if (Object.keys(rendererPayload).length > 0) {
          const rendererRes = await requireCallbacks().invokeRendererTool(
            'lyric_adjust_control',
            rendererPayload,
            abortSignal
          )
          const rChanges = (rendererRes.result as any)?.changes
          if (Array.isArray(rChanges)) rendererChanges = rChanges
        }

        const allChanges = [...new Set([...rendererChanges, ...mainRes.changes])]
        return {
          llmOutput: {
            changes: allChanges,
            desktopLyricOpen: mainRes.open,
            desktopLyricLocked: mainRes.locked,
            desktopLyricBounds: mainRes.bounds
          },
          summary: allChanges.length
            ? `已更新歌词与播放视图：${allChanges.join('、')}`
            : '歌词设置未变更'
        }
      }
    },

    {
      name: 'audio_device_and_dlna',
      title: '音频输出设备切换与 DLNA 局域网投屏',
      description:
        '列出本机声卡/耳机设备与局域网 DLNA 音箱电视(list)、切换本机输出设备(selectLocal)、A/B 双设备盲听切换(toggleAB)、播放输出测试提示音(playTestSound)、扫描局域网 DLNA 设备(scanDlna)、投屏到 DLNA 设备(castDlna)或断开投屏(disconnectDlna)。',
      category: 'audio',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['action', 'deviceId?'],
      inputSchema: z.object({
        action: z
          .enum([
            'list',
            'selectLocal',
            'toggleAB',
            'playTestSound',
            'scanDlna',
            'castDlna',
            'disconnectDlna'
          ])
          .describe('音频输出与投屏操作'),
        deviceId: z
          .string()
          .optional()
          .describe('selectLocal 时的本机 deviceId/名称，或 castDlna 时的 DLNA location/name')
      }),
      run: async (input, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'audio_device_and_dlna',
          input,
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    {
      name: 'karaoke_manage',
      title: '卡拉OK人声伴奏分离模型管理',
      description: '查看澜音内置 5 套本地 ONNX 卡拉OK人声/伴奏/鼓贝斯分离 AI 模型包列表与就绪状态(status)、下载模型包(download)或卸载删除模型包释放空间(remove)。若要打开实时伴唱面板请调 player_control(action="openKaraoke")。',
      category: 'audio',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['action', 'packId?'],
      inputSchema: z.object({
        action: z.enum(['status', 'download', 'remove']).describe('status 查看状态 | download 下载模型包 | remove 删除已下载模型包'),
        packId: z
          .enum(['spleeter-two', 'karaoke-duo', 'mdx-9703', 'spleeter-four', 'spleeter-five'])
          .optional()
          .describe('download 或 remove 时的模型包 ID')
      }),
      run: async ({ action, packId }, { abortSignal }) => {
        if ((action === 'download' || action === 'remove') && packId) {
          const res = await requireCallbacks().invokeRendererTool(
            'karaoke_manage',
            { action, packId },
            abortSignal
          )
          return {
            llmOutput: res.result,
            summary:
              res.summary ||
              (action === 'download' ? `已开始下载卡拉OK分离模型 ${packId}` : `已删除卡拉OK分离模型 ${packId}`)
          }
        }
        const statusRes = await requireCallbacks().invokeRendererTool(
          'karaoke_manage',
          { action: 'status' },
          abortSignal
        )
        return {
          llmOutput: {
            availablePacks: karaokePacks.map((p) => ({
              id: p.id,
              name: p.name,
              stems: p.stems,
              description: p.description
            })),
            installedStatus: statusRes.result
          },
          summary: '已读取卡拉OK人声伴奏分离模型状态'
        }
      }
    },

    // ==================== 8. Local Music, Downloads & Cache ====================
    {
      name: 'local_list_tracks',
      title: '检索与扫描本地音乐库',
      description: '按歌名、歌手、专辑检索本机已扫描的本地音频文件（返回 trackKey 可直接播放或加歌单），或触发重新扫描本地音乐目录。',
      category: 'local',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['keyword?', 'rescan?', 'limit?'],
      inputSchema: z.object({
        keyword: z.string().optional().describe('过滤关键词，不传则列出本地音乐'),
        rescan: z.boolean().optional().describe('设为 true 时先重新扫描用户配置的本地音乐文件夹'),
        limit: z.number().int().min(1).max(100).optional().describe('返回条数上限，默认 35')
      }),
      run: async ({ keyword, rescan = false, limit = 35 }, { abortSignal }) => {
        if (rescan) {
          await requireCallbacks()
            .invokeRendererTool('local_rescan', {}, abortSignal)
            .catch(() => {})
        }
        const all = localMusicIndexService.getAllSongs()
        const dirs = localMusicIndexService.getDirs()
        const kw = keyword?.trim().toLowerCase()
        const filtered = kw
          ? all.filter((item) =>
              [item.name, item.singer, item.albumName].some((field) =>
                String(field || '')
                  .toLowerCase()
                  .includes(kw)
              )
            )
          : all
        const slice = filtered.slice(0, limit)
        const registered = trackVault.registerMany(slice)
        return {
          llmOutput: {
            watchedDirectories: dirs,
            totalLocalLibrary: all.length,
            matchedCount: filtered.length,
            trackKeys: registered.trackKeys,
            tracks: registered.llmRecords
          },
          summary: kw
            ? `本地曲库匹配「${keyword}」共 ${filtered.length} 首`
            : `本地曲库共 ${all.length} 首音乐（监控 ${dirs.length} 个目录）`,
          tracks: registered.previews.slice(0, 6)
        }
      }
    },

    {
      name: 'local_music_manage',
      title: '本地音乐目录、在线匹配封面歌词与ID3标签管理',
      description:
        '管理本地音乐库进阶功能：查看监控文件夹列表(getDirs)、呼出文件夹选择框添加新本地目录(selectAndAddDirs)、移除监控目录(removeDir)、全量重扫(rescan)、为缺封面/歌词的本地歌曲批量联网匹配歌词与封面(batchMatch)、读取本地音频文件元数据标签(readTags)或修改写入标题/歌手/专辑 ID3 标签(writeTags)。',
      category: 'local',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['action', 'directory?', 'trackKeys?', 'title?', 'artist?', 'album?'],
      inputSchema: z.object({
        action: z
          .enum([
            'getDirs',
            'selectAndAddDirs',
            'removeDir',
            'rescan',
            'batchMatch',
            'readTags',
            'writeTags'
          ])
          .describe('本地曲库管理动作'),
        directory: z.string().optional().describe('action=removeDir 时要移除的文件夹路径'),
        trackKeys: z
          .array(z.string())
          .max(60)
          .optional()
          .describe('action=batchMatch 时指定的本地曲目 trackKeys（省略时自动挑选缺少封面或歌词的本地歌曲）'),
        trackKey: z.string().optional().describe('action=readTags 或 writeTags 时的目标本地曲目 trackKey'),
        includeLyrics: z.boolean().optional().describe('action=readTags 时是否一并读取内嵌歌词文本'),
        title: z.string().optional().describe('action=writeTags 时的新歌曲标题'),
        artist: z.string().optional().describe('action=writeTags 时的新歌手名'),
        album: z.string().optional().describe('action=writeTags 时的新专辑名')
      }),
      run: async (input, { abortSignal }) => {
        const payload: Record<string, unknown> = { ...input }
        if (input.trackKeys?.length) {
          const { songs } = trackVault.resolveMany(input.trackKeys)
          payload.songmids = songs.map((s) => String(s.songmid))
        }
        if (input.trackKey) {
          const song = trackVault.resolve(input.trackKey)
          if (!song || song.source !== 'local') {
            throw new Error('请传入有效的本地曲库歌曲 trackKey (source="local")')
          }
          payload.songmid = String(song.songmid)
          payload.filePath = song.path || song.url || ''
        }
        const res = await requireCallbacks().invokeRendererTool(
          'local_music_manage',
          payload,
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    {
      name: 'download_tracks',
      title: '下载歌曲',
      description:
        '将在线曲目加入后台下载队列（省略 trackKeys 默认下载当前播放曲目；跳过 source="local"）。省略 quality 时自动选取该音源插件与曲目共同支持的最高音质；传入超出插件 capabilities 的音质时会自动降级至插件支持的最高档位。',
      category: 'local',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['trackKeys?', 'quality?'],
      inputSchema: z.object({
        trackKeys: z
          .array(z.string())
          .max(50)
          .optional()
          .describe('真实 trackKey 数组；省略时下载当前播放曲目'),
        quality: z
          .string()
          .optional()
          .describe(
            '可选：目标音质（需在该歌曲所属音源插件支持的 qualities 范围内；用户未明确指定音质时省略）'
          )
      }),
      run: async ({ trackKeys, quality }, { abortSignal }) => {
        let songs: any[] | undefined
        let missing: string[] = []
        if (trackKeys?.length) {
          const resolved = trackVault.resolveMany(trackKeys)
          songs = resolved.songs
          missing = resolved.missing
          if (!songs.length) throw new Error(`未找到可下载的有效曲目 (${missing.join(', ')})`)
        }
        const res = await requireCallbacks().invokeRendererTool(
          'download_tracks',
          { songs, quality },
          abortSignal
        )
        return {
          llmOutput: {
            ...(res.result as object),
            ...(missing.length ? { skippedMissingKeys: missing } : {})
          },
          summary: res.summary || '已将歌曲加入下载队列'
        }
      }
    },

    {
      name: 'download_manage',
      title: '管理下载队列、并发数与打开下载文件夹',
      description:
        '查看下载队列任务与最大并发数(list)、全部暂停(pauseAll)、全部恢复(resumeAll)、重试失败任务(retryFailed)、清理已完成记录(clearCompleted)、清理失败记录(clearFailed)、修改下载最大并发数(setMaxConcurrent，1~10)、在系统资源管理器打开下载目录(openDownloadFolder)或定位已下载单曲文件(openTaskFile)。',
      category: 'local',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['action', 'maxConcurrent?', 'taskId?'],
      inputSchema: z.object({
        action: z
          .enum([
            'list',
            'pauseAll',
            'resumeAll',
            'retryFailed',
            'clearCompleted',
            'clearFailed',
            'setMaxConcurrent',
            'openDownloadFolder',
            'openTaskFile'
          ])
          .describe('下载管理操作'),
        maxConcurrent: z
          .number()
          .int()
          .min(1)
          .max(10)
          .optional()
          .describe('action=setMaxConcurrent 时的同时下载任务上限(1~10)'),
        taskId: z
          .string()
          .optional()
          .describe('action=openTaskFile 时的任务 ID 或歌曲名关键词')
      }),
      run: async (input, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'download_manage',
          input,
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    {
      name: 'storage_cache_inspect',
      title: '缓存占用清理、容量上限与存储目录管理',
      description:
        '查看音频/封面/歌词缓存占用明细、音质占比及缓存/下载存储路径(inspect)，一键清空全部播放缓存(clear)，设置最大缓存容量GB与最高缓存音质策略(setPolicy)，立即按上限淘汰旧缓存(enforceLimit)，在系统文件夹打开缓存目录(openCacheDir)/下载目录(openDownloadDir)，呼出对话框更换下载/缓存目录(selectDownloadDir/selectCacheDir)或恢复默认路径(resetDirectories)。',
      category: 'local',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['action?', 'maxSizeGb?', 'maxQuality?'],
      inputSchema: z.object({
        action: z
          .enum([
            'inspect',
            'clear',
            'setPolicy',
            'enforceLimit',
            'openCacheDir',
            'openDownloadDir',
            'selectDownloadDir',
            'selectCacheDir',
            'resetDirectories'
          ])
          .optional()
          .describe('默认 inspect 查看统计与目录路径'),
        maxSizeGb: z
          .number()
          .int()
          .min(1)
          .max(1024)
          .optional()
          .describe('action=setPolicy 时的最大缓存容量上限（单位 GB，1~1024）'),
        maxQuality: z
          .string()
          .optional()
          .describe('action=setPolicy 时的最高缓存音质（如 "flac"、"320k"；传空字符串 "" 表示不限制音质）')
      }),
      run: async ({ action = 'inspect', maxSizeGb, maxQuality }, { abortSignal }) => {
        if (action === 'clear') {
          await musicCacheService.clearCache()
          const info = await musicCacheService.getCacheInfo()
          return {
            llmOutput: { cleared: true, current: info },
            summary: `已清理播放缓存，当前占用 ${info.sizeFormatted}`
          }
        }
        if (action === 'inspect') {
          const info = await musicCacheService.getCacheInfo()
          const extra = await requireCallbacks()
            .invokeRendererTool('storage_and_cache_manage', { action: 'inspect' }, abortSignal)
            .catch(() => ({ result: {} }))
          return {
            llmOutput: {
              ...info,
              ...((extra.result as object) || {})
            },
            summary: `音频缓存 ${info.count} 首，总占用 ${info.sizeFormatted}（上限 ${info.maxFormatted}）`
          }
        }
        const res = await requireCallbacks().invokeRendererTool(
          'storage_and_cache_manage',
          { action, maxSizeGb, maxQuality },
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    // ==================== 9. Navigation, Window, System Settings, Network & Hotkeys ====================
    {
      name: 'app_navigate',
      title: '切换软件页面与全屏播放页',
      description:
        '切换到澜音任意页面或展开/收起全屏沉浸歌词页：发现页(/home/find)、我的歌单(/home/songlist)、本地音乐(/home/local)、最近播放(/home/recent)、社区(/home/community)、下载中心(/home/download)、听歌识曲(/home/recognize)、个人主页(/home/profile)、在线搜索页(/home/search)、设置中心任意分类(/settings)、打开指定歌单详情(playlist-detail)、展开全屏歌词播放页(full-player)或收起全屏播放页(close-full-player)。',
      category: 'navigation',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['target', 'settingsCategory?', 'playlistId?', 'searchKeyword?', 'fullPlayAction?'],
      inputSchema: z.object({
        target: z
          .enum([
            '/home/find',
            '/home/songlist',
            '/home/local',
            '/home/recent',
            '/home/community',
            '/home/download',
            '/home/recognize',
            '/home/profile',
            '/home/search',
            '/settings',
            'playlist-detail',
            'full-player',
            'close-full-player'
          ])
          .describe('目标页面或视图（展开软件内沉浸歌词封面页用 full-player）'),
        settingsCategory: z
          .string()
          .optional()
          .describe(
            'target=/settings 时精准打开的设置分类：appearance(外观) / playlist(播放与音效) / lyrics(歌词) / hotkeys(快捷键) / music(音乐源与音质) / plugins(插件管理与市场) / ai(小酱智能体) / storage(下载与缓存) / network(网络代理) / system(系统) / about(关于)'
          ),
        playlistId: z
          .string()
          .optional()
          .describe('target=playlist-detail 时打开的本地歌单 ID（也支持传歌单名称或 "我的喜欢"）'),
        searchKeyword: z.string().optional().describe('target=/home/search 时在搜索结果页展示的搜索词'),
        fullPlayAction: z
          .enum(['open', 'close', 'toggle'])
          .optional()
          .describe('target=full-player 时：open 展开(默认) | close 收起 | toggle 切换')
      }),
      run: async (input, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool('app_navigate', input, abortSignal)
        return {
          llmOutput: res.result ?? { navigated: true },
          summary: res.summary || `已跳转至 ${input.target}`
        }
      }
    },

    {
      name: 'app_window_control',
      title: '窗口形态、迷你模式、防息屏与版本更新控制',
      description:
        '控制澜音桌面窗口与系统级运行动作：fullPlayOpen/fullPlayClose(展开/收起软件内全屏歌词播放页)、windowFullscreen(切换操作系统无边框真全屏 F11)、miniModeOn/miniModeOff(进入/退出迷你播放器窗口)、minimize/maximize(最小化/最大化主窗口)、preventDisplaySleepOn/preventDisplaySleepOff(开启/关闭听歌防系统屏幕休眠)、checkForUpdates(检查软件新版本更新)、openLogsDir(打开澜音运行日志文件夹)。',
      category: 'navigation',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['action'],
      inputSchema: z.object({
        action: z
          .enum([
            'fullPlayOpen',
            'fullPlayClose',
            'windowFullscreen',
            'miniModeOn',
            'miniModeOff',
            'minimize',
            'maximize',
            'preventDisplaySleepOn',
            'preventDisplaySleepOff',
            'checkForUpdates',
            'openLogsDir'
          ])
          .describe('窗口或系统控制动作')
      }),
      run: async (input, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'app_window_control',
          input,
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    {
      name: 'app_get_settings',
      title: '读取软件全量设置与环境状态',
      description:
        '一次性读取澜音所有分类完整当前配置：外观(主题色、暗黑模式、标题栏风格、悬浮球、全局自定义背景全参数)、系统(关闭到托盘、页面预加载、系统媒体控件高清封面 smtcHiresCover、macOS状态栏歌词)、播放视觉与动效(黑胶/方封、流光背景渲染器 pixi|mesh|isolation|titanium、鼓点律动、频谱可视化、虚化/跳动/沉浸色/罗马音/AutoMix)、桌面歌词开关与锁定状态、默认音质与自动换源策略、下载命名与标签写入策略、全局快捷键及网络代理状态。',
      category: 'settings',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: [],
      inputSchema: z.object({}),
      run: async (_, { abortSignal }) => {
        const rendererRes = await requireCallbacks().invokeRendererTool(
          'app_get_settings',
          {},
          abortSignal
        )
        const hotkeys = configManager.get<HotkeyConfig>('hotkeys', defaultHotkeyConfig)
        const proxy = getNetworkProxyConfig()
        return {
          llmOutput: {
            ...(rendererRes.result as object),
            hotkeys,
            networkProxy: {
              mode: proxy.mode,
              protocol: proxy.protocol,
              host: proxy.host ? `${proxy.host}:${proxy.port}` : ''
            }
          },
          summary: '已读取软件全量偏好设置、播放视觉状态、快捷键与网络配置'
        }
      }
    },

    {
      name: 'app_update_settings',
      title: '修改外观、系统集成、全局背景、播放动效与下载标签设置',
      description:
        '直接修改澜音全量偏好开关：1) 系统集成：smtcHiresCover(系统媒体控件高清封面)、routePreloadEnabled(页面预加载)、closeToTray(关闭最小化到托盘)、macStatusBarLyricEnabled(macOS状态栏歌词)；2) 外观：theme(default翠绿/blue澜音蓝/pink樱花粉/orange暖阳橙/cyan青碧色)、isDarkMode、followSystemTheme、topBarStyle(windows|traffic-light 红绿灯风格)、showFloatBall(悬浮球)、globalBackground(启用全局自定义背景壁纸/视频、呼出文件选择框 pickLocalFile、透明度/模糊度/亮度/侧栏毛玻璃参数)；3) 播放画面与动效：layoutMode(cd|cover)、showLeftPanel、autoHideBottom、bgPlaying(动态背景)、backgroundRenderer(pixi经典流动|mesh网格渐变|isolation四色渐变|titanium钛金属流沙)、isBackgroundBeat(鼓点律动)、isAudioVisualizer(频谱可视化)、lyricFontSize；4) 存储与下载标签：autoCacheMusic、filenameTemplate(%t/%s/%a/%q/%u/%d)、tagWriteOptions(写入基础信息/内嵌封面/内嵌歌词/单独下载外置歌词文件及 lrc|enhanced-lrc|ttml|qrc|yrc 格式)。',
      category: 'settings',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: [
        'smtcHiresCover?',
        'theme?',
        'isDarkMode?',
        'topBarStyle?',
        'globalBackground?',
        'backgroundRenderer?',
        'bgPlaying?',
        'isAudioVisualizer?',
        'tagWriteOptions?'
      ],
      inputSchema: z.object({
        theme: z
          .enum(['default', 'green', 'blue', 'pink', 'orange', 'cyan'])
          .optional()
          .describe('应用主题色'),
        isDarkMode: z.boolean().optional().describe('是否开启暗黑模式'),
        followSystemTheme: z.boolean().optional().describe('是否跟随操作系统亮暗主题'),
        topBarStyle: z
          .enum(['windows', 'traffic-light'])
          .optional()
          .describe('窗口右上角控制按钮风格：windows 经典风格 | traffic-light 红绿灯圆点风格'),
        showFloatBall: z.boolean().optional().describe('是否显示桌面悬浮球'),
        springFestivalDisabled: z.boolean().optional().describe('是否关闭节日限定主题特效'),
        smtcHiresCover: z
          .boolean()
          .optional()
          .describe('是否开启「系统媒体控件高清封面」(SMTC / 系统媒体小窗向插件拉取高清大图封面)'),
        routePreloadEnabled: z.boolean().optional().describe('是否开启空闲时页面组件预加载'),
        closeToTray: z.boolean().optional().describe('点击主窗口关闭按钮时是否最小化到系统托盘后台播放'),
        macStatusBarLyricEnabled: z.boolean().optional().describe('是否开启 macOS 顶部菜单栏歌词'),
        globalBackground: z
          .object({
            enable: z.boolean().optional().describe('开启或关闭全局自定义壁纸/视频背景'),
            pickLocalFile: z
              .boolean()
              .optional()
              .describe('设为 true 时弹出系统文件选择框让用户挑选本地图片/GIF/视频作为背景'),
            filePath: z.string().optional().describe('直接指定本地图片/视频路径作为全局背景'),
            opacity: z.number().min(0).max(1).optional().describe('全局背景不透明度 (0~1)'),
            blur: z.number().min(0).max(50).optional().describe('全局背景模糊度 px (0~50)'),
            brightness: z.number().min(0).max(2).optional().describe('全局背景亮度 (0~2，默认 0.8)'),
            sidebarBlur: z.number().min(0).max(50).optional().describe('左侧导航栏毛玻璃模糊度 px (0~50)'),
            sidebarOpacity: z.number().min(0).max(1).optional().describe('左侧导航栏底色不透明度 (0~1)'),
            sidebarColor: z.string().optional().describe('左侧导航栏自定义底色 HEX（传空字符串 "" 恢复跟随主题）')
          })
          .optional()
          .describe('全局自定义背景设置'),
        layoutMode: z.enum(['cd', 'cover']).optional().describe('全屏播放页样式：cd 经典黑胶 | cover 沉浸方封'),
        showLeftPanel: z.boolean().optional().describe('全屏播放页是否显示左侧封面区'),
        autoHideBottom: z.boolean().optional().describe('全屏播放页鼠标闲置时是否自动隐藏底部控制栏'),
        bgPlaying: z.boolean().optional().describe('全屏播放页是否启用流光动态背景动画'),
        backgroundRenderer: z
          .enum(['pixi', 'mesh', 'isolation', 'titanium'])
          .optional()
          .describe('全屏播放页动态背景渲染器：pixi 经典流动 | mesh 网格渐变(支持鼓点) | isolation 四色渐变 | titanium 钛金属流沙(支持鼓点)'),
        isBackgroundBeat: z.boolean().optional().describe('全屏背景是否随低频鼓点律动（需 mesh 或 titanium 渲染器）'),
        isAudioVisualizer: z.boolean().optional().describe('全屏播放页底部是否显示实时音频频谱可视化'),
        lyricFontSize: z.number().min(18).max(72).optional().describe('全屏歌词字号（18~72）'),
        autoCacheMusic: z.boolean().optional().describe('播放歌曲时是否自动写入本地缓存'),
        filenameTemplate: z
          .string()
          .max(120)
          .optional()
          .describe('下载文件名模板，支持 %t(歌名) %s(歌手) %a(专辑) %u(来源) %q(音质) %d(日期)'),
        tagWriteOptions: z
          .object({
            basicInfo: z.boolean().optional().describe('下载音频时是否写入标题/歌手/专辑基础元数据标签'),
            cover: z.boolean().optional().describe('下载音频时是否将专辑封面内嵌到音频文件中'),
            lyrics: z.boolean().optional().describe('下载音频时是否将歌词内嵌到音频文件元数据中'),
            downloadLyrics: z.boolean().optional().describe('下载音频时是否在同目录单独生成同名外置歌词文件'),
            lyricFormat: z
              .enum(['lrc', 'enhanced-lrc', 'ttml', 'qrc', 'yrc', 'lys', 'lyl', 'lqe'])
              .optional()
              .describe('内嵌与外置歌词导出格式（如 lrc 标准逐行、enhanced-lrc 增强逐字、ttml Apple逐字含翻译对唱）'),
            lyricExtensionMode: z.enum(['auto', 'custom']).optional().describe('外置歌词文件后缀模式'),
            lyricExtension: z.string().max(16).optional().describe('指定外置歌词文件后缀，如 "lrc" 或 "ttml"')
          })
          .optional()
          .describe('下载音频元数据标签与外置歌词文件写入配置')
      }),
      run: async (input, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'app_update_settings',
          input,
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary || '已更新软件设置'
        }
      }
    },

    {
      name: 'music_source_and_fallback_config',
      title: '默认播放音质与自动换源策略配置',
      description:
        '查询(action="get")或配置(action="set")：1) 在线听歌默认音质(defaultQuality，可针对单音源 sourceId 或 applyToAllSources=true 统一应用到所有已启用插件音源，自动按插件实际支持的 qualities 协商)；2) 播放失败「自动换源」全套策略(fallbackEnabled 总开关、autoNextOnFail 失败自动跳下一首、跨插件/跨平台/音质降级子开关、策略执行顺序及尝试次数上限)。',
      category: 'settings',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: [
        'action',
        'defaultQuality?',
        'sourceId?',
        'applyToAllSources?',
        'fallbackEnabled?',
        'autoNextOnFail?'
      ],
      inputSchema: z.object({
        action: z.enum(['get', 'set']).describe('get 查看当前默认音质与自动换源配置 | set 修改配置'),
        defaultQuality: z
          .string()
          .optional()
          .describe('默认在线播放音质（如 "128k"、"320k"、"flac"、"flac24bit"、"hires"、"master" 等，自动按插件支持范围匹配）'),
        sourceId: z.string().optional().describe('设置单音源默认音质时的目标音源 ID；省略则作用于当前激活音源'),
        applyToAllSources: z.boolean().optional().describe('设为 true 时将该默认音质统一应用到所有支持它的插件音源'),
        fallbackEnabled: z.boolean().optional().describe('播放失败时是否开启「自动换源」兜底'),
        autoNextOnFail: z.boolean().optional().describe('所有换源策略尝试失败后是否自动跳过播放下一首'),
        enableCrossPlugin: z.boolean().optional().describe('自动换源策略：是否允许用其它插件解析同一平台歌曲'),
        enableCrossSource: z.boolean().optional().describe('自动换源策略：是否允许跨其它音乐平台查找同名歌曲'),
        enableQualityDowngrade: z.boolean().optional().describe('自动换源策略：是否允许按当前插件支持的音质逐档降级重试'),
        strategyOrder: z
          .array(z.enum(['plugin', 'source', 'quality']))
          .length(3)
          .optional()
          .describe('三种换源策略的执行先后顺序，包含 plugin、source、quality 三项'),
        pluginAttempts: z.number().int().min(1).max(10).optional().describe('跨插件尝试次数上限 (1~10)'),
        sourceAttempts: z.number().int().min(1).max(10).optional().describe('跨音源尝试次数上限 (1~10)'),
        preferPlatforms: z.boolean().optional().describe('跨音源换源时是否优先按平台顺序排序（false 则按歌曲匹配分排序）'),
        platformOrder: z.array(z.string()).optional().describe('自定义跨平台换源优先顺序（音源 ID 数组）')
      }),
      run: async (input, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'music_source_and_fallback_config',
          input,
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    {
      name: 'network_proxy_manage',
      title: '网络代理切换、测速与系统根证书信任',
      description:
        '读取(get)、切换并立即生效(set)、测试连通性与延迟(test)澜音全局网络代理(direct 直连不使用代理 | system 跟随系统代理 | custom 自定义 HTTP/SOCKS5 代理)，或开关 Node 侧信任系统根证书库(setTrustSystemCa，用于排查 Charles/Reqable 抓包或企业代理 HTTPS 证书报错)。',
      category: 'settings',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['action', 'mode?', 'protocol?', 'host?', 'port?', 'trustSystemCa?'],
      inputSchema: z.object({
        action: z
          .enum(['get', 'set', 'test', 'setTrustSystemCa'])
          .describe('get 查看 | set 保存并立即生效 | test 测试代理延迟 | setTrustSystemCa 切换信任系统证书'),
        mode: z
          .enum(['direct', 'system', 'custom'])
          .optional()
          .describe('direct 直连(默认，避免加速器干扰封面/音频加载) | system 系统代理 | custom 自定义代理'),
        protocol: z.enum(['http', 'socks5']).optional().describe('mode=custom 时的代理协议'),
        host: z.string().max(120).optional().describe('mode=custom 时的代理服务器地址，如 "127.0.0.1"'),
        port: z.string().max(10).optional().describe('mode=custom 时的代理端口，如 "7890"（若之前已保存过地址可省略复用已存地址）'),
        username: z.string().max(120).optional().describe('可选代理认证用户名'),
        password: z.string().max(120).optional().describe('可选代理认证密码'),
        trustSystemCa: z.boolean().optional().describe('action=setTrustSystemCa 时设为 true 开启信任系统根证书，false 关闭')
      }),
      run: async (input, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'network_proxy_manage',
          input,
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    {
      name: 'hotkey_manage',
      title: '系统级全局快捷键查询与改键',
      description:
        '查询全局快捷键绑定与冲突状态(get)、开启或关闭全局快捷键总开关(setEnabled)、修改某个功能的全局快捷键组合(setBinding)、清空某项绑定解决热键冲突(clearBinding)或一键恢复全部默认快捷键(resetDefault)。',
      category: 'settings',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['action', 'enabled?', 'hotkeyAction?', 'accelerator?'],
      inputSchema: z.object({
        action: z
          .enum(['get', 'setEnabled', 'setBinding', 'clearBinding', 'resetDefault'])
          .describe('快捷键管理操作'),
        enabled: z.boolean().optional().describe('action=setEnabled 时是否开启系统级全局快捷键'),
        hotkeyAction: z
          .enum([
            'toggle',
            'playPrev',
            'playNext',
            'seekBackward',
            'seekForward',
            'toggleDesktopLyric',
            'volumeDown',
            'volumeUp',
            'setPlayModeSequence',
            'setPlayModeRandom',
            'togglePlayModeSingle',
            'toggleLike'
          ])
          .optional()
          .describe('action=setBinding 或 clearBinding 时的目标功能 ID'),
        accelerator: z
          .string()
          .max(60)
          .optional()
          .describe('action=setBinding 时的 Electron 快捷键表达式，如 "CommandOrControl+Alt+D"、"Ctrl+Shift+Left"')
      }),
      run: async (input, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool('hotkey_manage', input, abortSignal)
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    {
      name: 'clipboard_write',
      title: '复制文本到系统剪贴板',
      description: '当用户希望把撰写好的乐评文章、歌单曲目清单、歌词或邀请码复制到剪贴板时调用。',
      category: 'settings',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['text', 'label?'],
      inputSchema: z.object({
        text: z.string().min(1).max(50_000).describe('要写入系统剪贴板的文本内容'),
        label: z.string().optional().describe('复制内容的简短说明，如“乐评文章”或“歌单曲目表”')
      }),
      run: async ({ text, label }) => {
        clipboard.writeText(text)
        return {
          llmOutput: { copied: true, length: text.length },
          summary: `已将${label ? `「${label}」` : '内容'}复制到剪贴板（${text.length} 字）`
        }
      }
    },

    {
      name: 'app_get_logs',
      title: '读取与分析澜音软件运行日志',
      description:
        '读取澜音客户端主进程与渲染层运行日志文件（自动对 API Key、Token、Cookie 及签名链接做隐私脱敏），支持按日志级别(error/warn/info/all)、模块作用域(scope: default/ipc/plugin/update/system/config/windows/process/renderer/server/shortcut)及关键词检索最近日志。当用户遇到软件报错、崩溃异常、更新失败、代理网络异常或要求“看看软件日志”时调用。',
      category: 'settings',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['level?', 'scope?', 'keyword?', 'limit?'],
      inputSchema: z.object({
        level: z
          .enum(['all', 'info', 'warn', 'error'])
          .optional()
          .describe(
            '日志级别过滤：error 仅看报错 | warn 看警告与报错 | info 看常规信息及报错(默认) | all 包含调试日志'
          ),
        scope: z
          .string()
          .max(40)
          .optional()
          .describe(
            '可选模块作用域过滤，如 "plugin"、"ipc"、"update"、"renderer"、"process"、"server"、"system"'
          ),
        keyword: z
          .string()
          .max(100)
          .optional()
          .describe('可选关键词过滤（不区分大小写，匹配日志内容或模块名）'),
        limit: z
          .number()
          .int()
          .min(10)
          .max(200)
          .optional()
          .describe('返回最近匹配的日志条数上限(10~200)，默认 80')
      }),
      run: async ({ level = 'info', scope, keyword, limit = 80 }) => {
        const report = await inspectAppLogs({ level, scope, keyword, limit })
        return {
          llmOutput: report,
          summary: `已读取软件运行日志（扫描 ${report.stats.scannedEntries} 条，error ${report.stats.errorCount} 条 / warn ${report.stats.warnCount} 条，返回 ${report.entries.length} 条）`
        }
      }
    },

    {
      name: 'app_version_and_update',
      title: '读取澜音软件版本与测速更新',
      description:
        '读取澜音客户端当前软件版本号与运行环境架构(action=version)、联网检查是否有新版本(action=check)、探测全部更新镜像延迟(action=probeMirrors)，或发起与软件内置完全一致的「镜像测速 + 交互式提问确认（静默差分更新 vs 全量安装包更新）」流程(action=update)。',
      category: 'settings',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['action'],
      inputSchema: z.object({
        action: z
          .enum(['version', 'check', 'probeMirrors', 'update'])
          .describe(
            'version 读取当前澜音版本号与环境信息 | check 检查是否有新版本 | probeMirrors 测速下载镜像 | update 测速并弹出交互卡片询问用户选择静默差分或全量更新'
          )
      }),
      run: async ({ action }, { abortSignal, toolCallId }) => {
        const updater = await import('../../autoUpdate')

        if (action === 'version') {
          const snap = updater.getAppVersionSnapshot()
          return {
            llmOutput: snap,
            summary: `澜音当前版本 v${snap.version} (${snap.platform}/${snap.normalizedArch})`
          }
        }

        if (action === 'probeMirrors') {
          const ranked = await updater.probeMirrors(undefined, abortSignal)
          const reachable = ranked.filter((r) => r.ms != null)
          return {
            llmOutput: {
              totalProbed: ranked.length,
              reachableCount: reachable.length,
              routes: ranked.slice(0, 15).map((r) => ({
                channel: r.url || 'direct (GitHub 原生直连)',
                ms: r.ms,
                status: r.ms == null ? 'timeout' : 'ok'
              }))
            },
            summary: `镜像测速完成：可用 ${reachable.length}/${ranked.length} 条线路`
          }
        }

        const checkRes = await updater.checkForUpdatesForAgent()
        if (!checkRes.hasUpdate || !checkRes.updateInfo) {
          return {
            llmOutput: {
              currentVersion: checkRes.currentVersion,
              hasUpdate: false,
              message: '当前已是最新版本，无需更新'
            },
            summary: `当前 v${checkRes.currentVersion} 已是最新版本`
          }
        }

        const info = checkRes.updateInfo
        const releaseDate = info.pub_date
          ? new Date(info.pub_date).toLocaleDateString('zh-CN')
          : '近期'

        if (action === 'check') {
          return {
            llmOutput: {
              currentVersion: checkRes.currentVersion,
              hasUpdate: true,
              latestVersion: info.name,
              releaseDate,
              notes: info.notes,
              supportsDifferential: checkRes.supportsDifferential,
              alreadyDownloaded: Boolean(checkRes.downloadedPath),
              isDownloading:
                checkRes.isDifferentialDownloading ||
                ['downloading', 'queued'].includes(checkRes.activeUpdateTask?.status || ''),
              activeUpdateTask: checkRes.activeUpdateTask
            },
            summary: `发现新版本 ${info.name}（当前 v${checkRes.currentVersion}，${checkRes.supportsDifferential ? '支持静默差分与全量更新' : '支持全量更新'}）`
          }
        }

        // action === 'update': Identical flow to AutoUpdateService (check active/paused/downloaded -> mirror speed test -> ask user -> download/install)
        if (
          checkRes.isDifferentialDownloading ||
          (checkRes.activeUpdateTask &&
            ['downloading', 'queued'].includes(checkRes.activeUpdateTask.status))
        ) {
          const pct = checkRes.isDifferentialDownloading
            ? Math.round(checkRes.downloadProgress.percent || 0)
            : Math.round(checkRes.activeUpdateTask?.progress || 0)
          return {
            llmOutput: {
              status: 'already-downloading',
              latestVersion: info.name,
              percent: pct
            },
            summary: `新版本 ${info.name} 已在后台下载中 (${pct}%)`
          }
        }

        const cb = requireCallbacks()
        if (!cb.requestUserInput) {
          throw new Error('当前环境不支持交互式更新确认，无法在未经确认下执行更新')
        }

        // Case 1: Update already downloaded -> ask user before quitAndInstall()
        if (checkRes.downloadedPath) {
          const installPayload: AgentInteractivePromptPayload = {
            kind: 'options',
            prompt: `新版本 ${info.name} 已下载就绪，是否立即重启澜音完成安装？`,
            description: `发布时间：${releaseDate}`,
            options: [
              {
                label: '立即重启并安装',
                value: 'install_now',
                recommended: true,
                description: '退出当前窗口并立即应用新版本更新'
              },
              {
                label: '稍后手动重启',
                value: 'later',
                description: '保留已下载的更新包，不打断当前听歌'
              }
            ],
            selectionMode: 'single',
            layout: 'cards',
            allowCustom: false
          }

          const installAns = await cb.requestUserInput({
            toolCallId: toolCallId || '',
            spec: {
              name: 'app_version_and_update',
              title: '确认重启安装新版本'
            } as InternalToolSpec,
            promptPayload: installPayload,
            signal: abortSignal
          })

          if (installAns.action === 'cancelled') throw new Error('操作已取消')
          const picked = installAns.answers?.options?.selected?.[0]
          if (installAns.action === 'submit' && picked === 'install_now') {
            setTimeout(() => {
              updater.quitAndInstall()
            }, 450)
            return {
              llmOutput: {
                status: 'installing',
                latestVersion: info.name,
                promptPayload: installPayload,
                selectedLabels: ['立即重启并安装']
              },
              summary: `正在重启并安装澜音 ${info.name}`
            }
          }
          return {
            llmOutput: {
              status: 'deferred-install',
              latestVersion: info.name,
              promptPayload: installPayload,
              selectedLabels: ['稍后手动重启']
            },
            summary: `已保留 ${info.name} 更新包，稍后重启即可完成安装`
          }
        }

        // Case 2: Paused update task exists in DownloadManager -> ask whether to resume or re-probe
        if (checkRes.activeUpdateTask?.status === 'paused') {
          const pausedPayload: AgentInteractivePromptPayload = {
            kind: 'options',
            prompt: `发现未完成的更新下载任务 (${info.name})，要继续下载吗？`,
            options: [
              {
                label: '继续断点下载',
                value: 'resume',
                recommended: true,
                description: '在「下载管理」中恢复此前的全量更新包下载'
              },
              {
                label: '重新测速并重选方式',
                value: 'reselect',
                description: '重新测速全部镜像并选择静默差分或全量更新'
              },
              {
                label: '暂不更新',
                value: 'cancel',
                description: '保持暂停状态，暂不更新'
              }
            ],
            selectionMode: 'single',
            layout: 'cards',
            allowCustom: false
          }
          const pausedAns = await cb.requestUserInput({
            toolCallId: toolCallId || '',
            spec: {
              name: 'app_version_and_update',
              title: '发现未完成的更新任务'
            } as InternalToolSpec,
            promptPayload: pausedPayload,
            signal: abortSignal
          })
          if (pausedAns.action === 'cancelled') throw new Error('操作已取消')
          const pausedChoice = pausedAns.answers?.options?.selected?.[0]
          if (pausedAns.action === 'skip' || pausedChoice === 'cancel') {
            return {
              llmOutput: {
                status: 'declined',
                latestVersion: info.name,
                promptPayload: pausedPayload,
                selectedLabels: ['暂不更新']
              },
              summary: '已保持暂停，暂不继续更新'
            }
          }
          if (pausedChoice === 'resume') {
            updater.resumePausedUpdateTask(checkRes.activeUpdateTask.id)
            return {
              llmOutput: {
                status: 'resumed',
                latestVersion: info.name,
                promptPayload: pausedPayload,
                selectedLabels: ['继续断点下载']
              },
              summary: `已在后台恢复下载澜音 ${info.name}`
            }
          }
        }

        // Case 3: Run concurrent mirror speed test (identical to AutoUpdateService.askChannelAndDownload)
        let ranked: Array<{ url: string; ms: number | null }> = []
        try {
          ranked = (await updater.probeMirrors(undefined, abortSignal)) || []
        } catch {
          ranked = [{ url: '', ms: null }]
        }
        if (!ranked.length) ranked = [{ url: '', ms: null }]

        const okRoutes = ranked.filter((r) => r.ms != null)
        const fastestRoute = okRoutes.reduce<{ url: string; ms: number | null } | null>(
          (best, cur) => (!best || (cur.ms as number) < (best.ms as number) ? cur : best),
          null
        )

        // Include direct route + top 6 fastest mirrors (up to 7 options total) so user sees both direct and fastest mirrors
        const directEntry = ranked.find((r) => r.url === '') ?? { url: '', ms: null }
        const topMirrors = ranked.filter((r) => r.url !== '').slice(0, 6)
        const candidateRoutes = [directEntry, ...topMirrors]

        const mirrorOptions: AgentQuestionOption[] = candidateRoutes.map((item) => {
          const isDirect = item.url === ''
          const hostLabel = isDirect
            ? '原生直连（GitHub）'
            : item.url.replace(/^https?:\/\//, '').replace(/\/$/, '')
          const isFastest =
            fastestRoute != null ? item.url === fastestRoute.url : isDirect
          return {
            label: hostLabel,
            value: isDirect ? '__direct__' : item.url,
            badge: item.ms == null ? '超时' : `${item.ms} ms`,
            recommended: isFastest,
            description: isDirect
              ? '直连 GitHub 官方源下载'
              : `代理镜像加速：${item.url}`
          }
        })

        const plainNotes = String(info.notes || '')
          .replace(/[#*`>-]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 88)

        const modeOptions: AgentQuestionOption[] = checkRes.supportsDifferential
          ? [
              {
                label: '静默差分更新',
                value: 'differential',
                badge: '体积小·快',
                recommended: true,
                description:
                  '后台静默仅下载变化部分，完成后提示重启（若差分异常将自动回退所选测速线路全量下载）'
              },
              {
                label: '全量安装包更新',
                value: 'full',
                badge: '完整包',
                description: '使用所选测速线路下载完整安装包至「下载管理」，适合作为备用方案'
              }
            ]
          : [
              {
                label: '全量安装包更新',
                value: 'full',
                badge: '完整包',
                recommended: true,
                description: '当前包体需走全量更新，将通过所选测速线路加入「下载管理」后台下载'
              }
            ]

        const updatePromptPayload: AgentInteractivePromptPayload = {
          kind: 'questions',
          title: `发现澜音新版本 ${info.name}（当前 v${checkRes.currentVersion}）`,
          questions: [
            {
              id: 'mode',
              header: '更新方式',
              question: `发布于 ${releaseDate}${plainNotes ? `（${plainNotes}）` : ''}，请选择更新模式：`,
              options: modeOptions,
              multiSelect: false,
              allowCustom: false
            },
            {
              id: 'mirror',
              header: '测速线路',
              question: `已完成 ${ranked.length} 条镜像实时测速（可用 ${okRoutes.length}/${ranked.length}），请选择下载线路：`,
              options: mirrorOptions,
              multiSelect: false,
              allowCustom: true,
              placeholder: '输入自定义 HTTPS 镜像前缀…'
            }
          ]
        }

        const userChoice = await cb.requestUserInput({
          toolCallId: toolCallId || '',
          spec: {
            name: 'app_version_and_update',
            title: '选择澜音更新方式与测速线路'
          } as InternalToolSpec,
          promptPayload: updatePromptPayload,
          signal: abortSignal
        })

        if (userChoice.action === 'cancelled') {
          throw new Error('操作已取消')
        }

        if (userChoice.action === 'skip') {
          return {
            llmOutput: {
              status: 'skipped',
              latestVersion: info.name,
              promptPayload: updatePromptPayload,
              message: '用户选择暂不更新软件。'
            },
            summary: `已暂缓更新至 ${info.name}`
          }
        }

        const rawMode = userChoice.answers?.mode?.selected?.[0]
        const chosenMode: 'differential' | 'full' =
          rawMode === 'differential' && checkRes.supportsDifferential ? 'differential' : 'full'

        const customMirror = userChoice.answers?.mirror?.customText?.trim() || ''
        const selectedMirrorVal = userChoice.answers?.mirror?.selected?.[0] || ''
        const chosenMirror = /^https:\/\//i.test(customMirror)
          ? customMirror
          : selectedMirrorVal === '__direct__'
            ? ''
            : selectedMirrorVal

        const chosenMirrorOption = mirrorOptions.find(
          (o) => o.value === (chosenMirror === '' ? '__direct__' : chosenMirror)
        )
        const mirrorLabel =
          chosenMirrorOption?.label || (chosenMirror ? chosenMirror : '原生直连（GitHub）')
        const modeLabel = chosenMode === 'differential' ? '静默差分更新' : '全量安装包更新'

        // Trigger the exact internal autoUpdate download pipeline asynchronously
        void updater.downloadUpdate(chosenMode, chosenMirror)

        return {
          llmOutput: {
            status: 'answered',
            downloadStarted: true,
            currentVersion: checkRes.currentVersion,
            targetVersion: info.name,
            mode: chosenMode,
            modeLabel,
            mirror: chosenMirror || 'direct',
            mirrorLabel,
            mirrorLatency: chosenMirrorOption?.badge,
            promptPayload: updatePromptPayload,
            answers: [
              {
                id: 'mode',
                header: '更新方式',
                selectedValues: [chosenMode],
                selectedLabels: [modeLabel]
              },
              {
                id: 'mirror',
                header: '测速线路',
                selectedValues: [chosenMirror || '__direct__'],
                selectedLabels: [
                  chosenMirrorOption?.badge
                    ? `${mirrorLabel} (${chosenMirrorOption.badge})`
                    : mirrorLabel
                ]
              }
            ]
          },
          summary: `已启动 ${info.name} ${modeLabel}（线路：${mirrorLabel}）`
        }
      }
    },

    // ==================== 10. Plugin Ecosystem, Market & Extension Actions ====================
    {
      name: 'plugin_list_installed',
      title: '诊断已安装插件与能力分配',
      description:
        '列出所有已安装 v2/v3 插件、运行状态、错误日志摘要，以及各插件提供的音源(providers)、导入器(importers)、兼容宿主(guestAdapters)、页面(pages)与扩展动作(actions)。',
      category: 'plugin',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: [],
      inputSchema: z.object({}),
      run: async () => {
        const list = await pluginService.getPluginsList()
        const plugins = list.map((p: any) => ({
          pluginId: p.pluginId,
          id: p.descriptor?.id || p.pluginId,
          name: p.pluginInfo?.name || p.pluginName,
          version: p.pluginInfo?.version || '',
          runtime: p.runtime,
          enabled: p.enabled,
          status: p.status,
          loadError: p.loadError || undefined,
          providers: (p.descriptor?.providers ?? []).map((pr: any) => ({
            id: pr.id,
            name: pr.name,
            qualities: pr.qualities
          })),
          guestAdapters: (p.descriptor?.guestAdapters ?? []).map((ga: any) => ({
            id: ga.id,
            title: ga.title
          })),
          importers: (p.descriptor?.importers ?? []).map((im: any) => ({
            id: im.id,
            title: im.title
          })),
          pages: (p.descriptor?.pages ?? []).map((pg: any) => ({
            id: pg.id,
            title: pg.title,
            mount: pg.mount
          })),
          aiTools: (p.descriptor?.aiTools ?? []).map((toolDecl: any) => ({
            id: toolDecl.id,
            name: toolDecl.name,
            title: toolDecl.title,
            description: toolDecl.description,
            risk: toolDecl.risk ?? 'mutate'
          })),
          aiSkills: (p.descriptor?.aiSkills ?? []).map((skillDecl: any) => ({
            id: `plugin:${p.descriptor?.id || p.pluginId}:${skillDecl.id}`,
            localId: skillDecl.id,
            name: skillDecl.name,
            description: skillDecl.description,
            tools: skillDecl.tools ?? []
          })),
          actions: (p.descriptor?.actions ?? [])
            .filter((act: any) => !isInternalPluginAction(act.id, p.descriptor))
            .map((act: any) => ({
              id: act.id,
              title: act.title,
              description: act.description
            }))
        }))
        return {
          llmOutput: {
            total: plugins.length,
            enabledCount: plugins.filter((p) => p.enabled).length,
            plugins
          },
          summary: `已安装 ${plugins.length} 个插件（运行中 ${plugins.filter((p) => p.enabled).length} 个）`
        }
      }
    },

    {
      name: 'plugin_market_browse',
      title: '浏览官方插件市场与检查插件更新',
      description:
        '查询澜音内置插件市场目录、对比本机已安装插件版本找出可更新插件，并可联网测速各插件市场节点(refresh=true)。',
      category: 'plugin',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['refresh?'],
      inputSchema: z.object({
        refresh: z
          .boolean()
          .optional()
          .describe('是否联网刷新最新市场索引并对全部市场节点测速（检查插件更新时建议传 true）')
      }),
      run: async ({ refresh = false }, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'plugin_market_browse',
          { refresh },
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary
        }
      }
    },

    {
      name: 'plugin_market_update',
      title: '测速并交互式更新已安装插件',
      description:
        '与软件内置插件市场完全同源的插件更新工具：自动对官方插件市场各节点测速、比对本机可更新插件版本，并在对话流弹出交互卡片向用户提问确认「要更新的插件 + 静默快捷热更(silent) vs 全量覆盖更新(full) + 市场测速节点」，确认后自动执行 SHA-256 校验更新。',
      category: 'plugin',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['pluginIdOrName?'],
      inputSchema: z.object({
        pluginIdOrName: z
          .string()
          .optional()
          .describe('可选：指定要检查更新的某个插件 ID 或名称；省略则自动检查全部已安装插件')
      }),
      run: async ({ pluginIdOrName }, { abortSignal, toolCallId }) => {
        const cb = requireCallbacks()
        if (!cb.requestUserInput) {
          throw new Error('当前环境不支持交互式更新确认，无法在未经确认下更新插件')
        }

        // Step 1: Probe market nodes & inspect updatable installed plugins in renderer
        const probeRes = await cb.invokeRendererTool(
          'plugin_market_probe_updates',
          { pluginIdOrName },
          abortSignal
        )
        const data = (probeRes.result || {}) as {
          hostVersion?: string
          updatable?: Array<{
            id: string
            name: string
            currentVersion: string
            latestVersion: string
            apiVersion: number
            sha256: string
            description?: string
          }>
          incompatibleUpdates?: Array<{
            id: string
            name: string
            latestVersion: string
            reasons: string[]
          }>
          routes?: Array<{ id: string; name: string; ms: number | null }>
          activeRoute?: string | null
          currentRoutePref?: string
        }

        const updatable = Array.isArray(data.updatable) ? data.updatable : []
        if (updatable.length === 0) {
          return {
            llmOutput: {
              hasUpdates: false,
              hostVersion: data.hostVersion,
              incompatibleUpdates: data.incompatibleUpdates ?? [],
              routes: data.routes ?? []
            },
            summary: pluginIdOrName
              ? `插件「${pluginIdOrName}」当前已是最新兼容版本`
              : '所有已安装插件均已是最新兼容版本'
          }
        }

        const routes = Array.isArray(data.routes) ? data.routes : []
        const okRoutes = routes
          .filter((r) => r.ms != null)
          .sort((a, b) => (a.ms as number) - (b.ms as number))
        const failedRoutes = routes.filter((r) => r.ms == null)
        const fastest = okRoutes[0]

        const routeOptions: AgentQuestionOption[] = [
          {
            label: '自动选择最快节点',
            value: 'auto',
            badge: fastest ? `最快 ${fastest.ms} ms` : '自动',
            recommended: true,
            description: fastest
              ? `当前测速最快节点为 ${fastest.name} (${fastest.ms} ms)，失败自动轮询备用节点`
              : '自动按实时延迟择优并轮询容错'
          },
          ...[...okRoutes, ...failedRoutes].slice(0, 6).map((r) => ({
            label: r.name,
            value: r.id,
            badge: r.ms == null ? '不可用' : `${r.ms} ms`,
            description: `固定使用节点 ${r.id}`
          }))
        ]

        const pluginOptions: AgentQuestionOption[] = updatable.map((item) => ({
          label: item.name,
          value: item.id,
          badge: `v${item.currentVersion} → v${item.latestVersion}`,
          recommended: true,
          description: item.description || `升级至 V${item.apiVersion} · v${item.latestVersion}`
        }))

        const promptPayload: AgentInteractivePromptPayload = {
          kind: 'questions',
          title: `发现 ${updatable.length} 款插件可更新`,
          questions: [
            {
              id: 'plugins',
              header: '待更插件',
              question: '请勾选本次要更新的插件：',
              options: pluginOptions,
              multiSelect: true,
              allowCustom: false
            },
            {
              id: 'mode',
              header: '更新方式',
              question: '请选择插件更新方式：',
              options: [
                {
                  label: '静默快捷更新',
                  value: 'silent',
                  badge: '推荐·热更',
                  recommended: true,
                  description:
                    '与插件市场「一键更新」相同：校验 SHA-256 且无新增敏感权限时直接后台静默热更新（若含权限变更将提示确认）'
                },
                {
                  label: '全量重装更新',
                  value: 'full',
                  badge: '完整覆盖',
                  description:
                    '重新拉取完整插件包并执行全量权限核验与覆盖重装（适合插件异常修复或包含权限变更时）'
                }
              ],
              multiSelect: false,
              allowCustom: false
            },
            {
              id: 'route',
              header: '测速节点',
              question: `已完成 ${routes.length} 个市场节点测速（可用 ${okRoutes.length}/${routes.length}），请选择下载节点：`,
              options: routeOptions,
              multiSelect: false,
              allowCustom: false
            }
          ]
        }

        const decision = await cb.requestUserInput({
          toolCallId: toolCallId || '',
          spec: {
            name: 'plugin_market_update',
            title: '确认插件更新方式与测速节点'
          } as InternalToolSpec,
          promptPayload,
          signal: abortSignal
        })

        if (decision.action === 'cancelled') {
          throw new Error('操作已取消')
        }

        const selectedIds = decision.answers?.plugins?.selected ?? []
        if (decision.action === 'skip' || selectedIds.length === 0) {
          return {
            llmOutput: {
              status: 'skipped',
              promptPayload,
              message: '用户选择暂不更新插件。'
            },
            summary: '已取消本次插件更新'
          }
        }

        const chosenMode =
          decision.answers?.mode?.selected?.[0] === 'full' ? 'full' : 'silent'
        const chosenRoute = decision.answers?.route?.selected?.[0] || 'auto'

        const execRes = await cb.invokeRendererTool(
          'plugin_market_execute_update',
          {
            pluginIds: selectedIds,
            mode: chosenMode,
            route: chosenRoute
          },
          abortSignal
        )

        const selectedPluginLabels = updatable
          .filter((u) => selectedIds.includes(u.id))
          .map((u) => `${u.name} v${u.latestVersion}`)
        const modeLabel = chosenMode === 'silent' ? '静默快捷更新' : '全量重装更新'
        const routeLabel =
          routeOptions.find((r) => r.value === chosenRoute)?.label || chosenRoute

        return {
          llmOutput: {
            status: 'answered',
            ...(typeof execRes.result === 'object' && execRes.result ? execRes.result : {}),
            promptPayload,
            answers: [
              {
                id: 'plugins',
                header: '更新插件',
                selectedValues: selectedIds,
                selectedLabels: selectedPluginLabels
              },
              {
                id: 'mode',
                header: '更新方式',
                selectedValues: [chosenMode],
                selectedLabels: [modeLabel]
              },
              {
                id: 'route',
                header: '测速节点',
                selectedValues: [chosenRoute],
                selectedLabels: [routeLabel]
              }
            ]
          },
          summary: execRes.summary || `已完成 ${selectedPluginLabels.length} 款插件${modeLabel}`
        }
      }
    },

    {
      name: 'plugin_market_install',
      title: '从官方插件市场安装或更新插件',
      description:
        '从澜音官方插件市场安装或更新指定插件（支持传插件市场 ID 或插件名称；敏感操作，需用户在对话卡片确认后自动校验 SHA-256 并热加载生效）。',
      category: 'plugin',
      risk: 'destructive',
      defaultPolicy: 'confirm',
      source: 'builtin',
      parameterSummary: ['pluginIdOrName'],
      inputSchema: z.object({
        pluginIdOrName: z.string().min(1).describe('官方插件市场中的插件 ID 或名称')
      }),
      run: async ({ pluginIdOrName }, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'plugin_market_install',
          { pluginIdOrName },
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary || `已安装插件「${pluginIdOrName}」`
        }
      }
    },

    {
      name: 'plugin_open_page',
      title: '打开插件专属界面',
      description: '打开已启用插件挂载在侧栏或设置中的自定义扩展页面或抽屉视图。',
      category: 'plugin',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['pluginId', 'pageId'],
      inputSchema: z.object({
        pluginId: z.string().min(1).describe('插件 ID'),
        pageId: z.string().min(1).describe('页面 ID')
      }),
      run: async ({ pluginId, pageId }, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'plugin_open_page',
          { pluginId, pageId },
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary || `已打开插件页面 ${pageId}`
        }
      }
    },

    {
      name: 'plugin_import_playlist',
      title: '通过插件导入外部平台歌单',
      description: '调用已启用插件提供的外部歌单导入器，根据第三方平台歌单链接或歌单号一键导入为澜音本地歌单。',
      category: 'plugin',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['value', 'importerId?'],
      inputSchema: z.object({
        value: z.string().min(1).describe('外部平台歌单链接或歌单号'),
        importerId: z.string().optional().describe('指定导入器 publicId，不传自动选择可用导入器')
      }),
      run: async ({ value, importerId }, { abortSignal }) => {
        const res = await requireCallbacks().invokeRendererTool(
          'plugin_import_playlist',
          { value, importerId },
          abortSignal
        )
        return {
          llmOutput: res.result,
          summary: res.summary || '已完成外部歌单导入'
        }
      }
    },

    {
      name: 'plugin_invoke_action',
      title: '调用插件扩展动作',
      description:
        '通过通用网关调用任意已启用插件暴露的 action（可先通过 plugin_list_installed 查看该插件支持的 action id 列表）。',
      category: 'plugin',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['pluginId', 'actionId', 'input?'],
      inputSchema: z.object({
        pluginId: z
          .string()
          .min(1)
          .describe('插件 ID（pluginId 或 publicId，也可传插件名称）'),
        actionId: z.string().min(1).describe('要调用的插件动作 actionId'),
        input: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('传递给该动作的 JSON 参数对象（无参数可省略）')
      }),
      run: async ({ pluginId, actionId, input = {} }, { abortSignal }) => {
        const snapshot = pluginService.snapshotPlugins()
        const matched = snapshot.find(
          (p: any) =>
            p.pluginId === pluginId ||
            p.descriptor?.id === pluginId ||
            p.pluginInfo?.name === pluginId ||
            p.descriptor?.name === pluginId
        )
        const targetId = matched?.pluginId || pluginId
        const displayName =
          matched?.pluginInfo?.name || matched?.descriptor?.name || matched?.pluginName || pluginId
        const host = pluginService.getPluginById(targetId)
        if (!host || host.isDisabled()) {
          throw new Error(`插件「${displayName}」当前未运行或未启用`)
        }
        const result = await host.invokeV2Action(
          actionId,
          input,
          abortSignal ?? AbortSignal.timeout(20_000)
        )
        return {
          llmOutput: result ?? { executed: true, plugin: displayName, action: actionId },
          summary: `已执行「${displayName}」的功能动作`
        }
      }
    },

    {
      name: 'plugin_set_enabled',
      title: '启用或停用插件',
      description: '启用或停用指定的已安装插件（敏感系统级操作，默认需用户在对话卡片确认）。',
      category: 'plugin',
      risk: 'destructive',
      defaultPolicy: 'confirm',
      source: 'builtin',
      parameterSummary: ['pluginId', 'enabled', 'pluginName?'],
      inputSchema: z.object({
        pluginId: z.string().min(1).describe('插件 pluginId'),
        enabled: z.boolean().describe('true 启用，false 停用'),
        pluginName: z.string().optional().describe('插件名称')
      }),
      run: async ({ pluginId, enabled, pluginName }) => {
        await pluginService.setPluginEnabled(pluginId, enabled)
        return {
          llmOutput: { pluginId, enabled },
          summary: `已${enabled ? '启用' : '停用'}插件「${pluginName || pluginId}」`
        }
      }
    },

    {
      name: 'plugin_uninstall',
      title: '卸载插件',
      description: '永久卸载并清理指定插件（不可逆高危操作，必须经用户在对话卡片确认）。',
      category: 'plugin',
      risk: 'destructive',
      defaultPolicy: 'confirm',
      source: 'builtin',
      parameterSummary: ['pluginId', 'pluginName?'],
      inputSchema: z.object({
        pluginId: z.string().min(1).describe('插件 pluginId'),
        pluginName: z.string().optional().describe('插件名称')
      }),
      run: async ({ pluginId, pluginName }) => {
        const res = await pluginService.uninstallPlugin(pluginId)
        return {
          llmOutput: res,
          summary: `已卸载插件「${pluginName || pluginId}」`
        }
      }
    },

    {
      name: 'plugin_get_logs',
      title: '读取与分析插件运行日志',
      description:
        '读取已安装插件的沙箱运行日志、加载错误(loadError)、熔断/依赖阻塞状态及统计信息（自动对密钥、Token、Cookie 与签名 URL 脱敏）。支持指定单个插件 ID/名称读取完整日志，也支持不传 pluginIdOrName 一键扫描全部已安装插件的报错与警告汇总。当用户遇到“搜不到歌”、“音源解析报错”、“插件装上不能用”或让小酱“看下插件日志分析原因”时调用。',
      category: 'plugin',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['pluginIdOrName?', 'level?', 'keyword?', 'limit?'],
      inputSchema: z.object({
        pluginIdOrName: z
          .string()
          .max(120)
          .optional()
          .describe(
            '目标插件 pluginId、manifestId、插件名称或音源 ID（如 "kw"、"wy"）；省略时自动巡检所有已安装插件的异常与 warn/error 日志'
          ),
        level: z
          .enum(['all', 'info', 'warn', 'error'])
          .optional()
          .describe(
            '日志级别：查单插件默认 all；全局巡检默认 warn（返回 warn + error）；设为 error 仅看报错'
          ),
        keyword: z
          .string()
          .max(100)
          .optional()
          .describe('可选关键词过滤（如 "403"、"timeout"、"getMusicUrl"）'),
        limit: z
          .number()
          .int()
          .min(5)
          .max(150)
          .optional()
          .describe('每个插件返回的最近日志条数上限(5~150)，单插件默认 60，全局巡检默认 25')
      }),
      run: async ({ pluginIdOrName, level, keyword, limit }) => {
        const report = await inspectPluginLogs({
          pluginIdOrName,
          level,
          keyword,
          limit
        })
        const totalErrors = report.plugins.reduce((sum, p) => sum + p.logStats.errorCount, 0)
        const targetLabel = pluginIdOrName
          ? report.plugins.length === 1
            ? `插件「${report.plugins[0].name}」`
            : `匹配「${pluginIdOrName}」的 ${report.plugins.length} 款插件`
          : `全部 ${report.plugins.length} 款插件`
        return {
          llmOutput: report,
          summary: `已读取${targetLabel}日志（累计发现 ${totalErrors} 条 error${report.diagnosticHints.length ? `，${report.diagnosticHints.length} 条诊断线索` : ''}）`
        }
      }
    },

    // ==================== 12. Zero-Key Web Search & Public Page Extraction ====================
    {
      name: 'web_search',
      title: '在线联网搜索',
      description:
        '查询或补充网页上的公开信息，例如实时资讯、演唱会歌单或歌曲创作背景。对回答有实质帮助时可以主动使用。查看或解读当前歌词先用 music_get_lyrics，找可播放曲目先用 music_search / music_batch_search。query 保持 2~4 个核心词，已有足够信息就直接回答，避免重复搜索。',
      category: 'web',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['query', 'mode?', 'limit?', 'includeDomains?', 'excludeDomains?'],
      inputSchema: z.object({
        query: z
          .string()
          .min(1)
          .max(200)
          .describe('紧凑精准的搜索关键词（查时效/近期信息时建议带上具体年份或月份）'),
        mode: z
          .enum(['auto', 'chinese', 'global', 'encyclopedia', 'verify'])
          .optional()
          .describe(
            '路由模式：auto 自动识别中英文(默认) | chinese 中文生态优先(搜狗/必应/百度) | global 国际优先(DuckDuckGo/必应/维基) | encyclopedia 百科考据优先 | verify 四引擎交叉核验防幻觉'
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(10)
          .optional()
          .describe('返回去重后的紧凑证据条数(1~10)，默认 6'),
        includeDomains: z
          .array(z.string())
          .max(8)
          .optional()
          .describe('仅保留指定域名及其子域名的结果（如 ["wikipedia.org", "douban.com"]）'),
        excludeDomains: z
          .array(z.string())
          .max(8)
          .optional()
          .describe('排除指定域名的结果')
      }),
      run: async (
        { query, mode = 'auto', limit = 6, includeDomains, excludeDomains },
        { abortSignal, managedSearchAuth }
      ) => {
        const cfg = agentStore.getConfig()
        const res = await webSearchService.searchWeb({
          query,
          mode,
          limit,
          includeDomains,
          excludeDomains,
          searxngUrl: cfg.searxngUrl,
          deepseekAuth: managedSearchAuth ?? resolveDeepSeekAuthFromConfig(cfg),
          signal: abortSignal
        })
        const engineDesc = res.searchedEngines.join('/') || '无可用引擎'
        const multiTag = res.multiSourceCount > 0 ? `，${res.multiSourceCount} 条多源印证` : ''
        return {
          llmOutput: res,
          summary:
            res.resultCount > 0
              ? `联网检索「${query}」命中 ${res.resultCount} 条结果（${engineDesc}${multiTag}）`
              : `联网检索「${query}」未命中可用结果（已尝试 ${engineDesc}）`
        }
      }
    },

    {
      name: 'web_fetch',
      title: '读取在线网页正文',
      description:
        '读取单个公开 http/https 网页、纯文本或 JSON 接口，剥离脚本与广告噪音后清洗为紧凑 Markdown（内置 SSRF 内网隔离防护）。适用于：① web_search 摘要不够完整时深读选定网页（如完整 OST 曲目表、演唱会 Setlist、奖项名单）；② 用户直接发来一篇文章/乐评/歌单网页链接，提取其中提到的歌曲并联动 music_batch_search 一键在澜音成单播放。',
      category: 'web',
      risk: 'read',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['url', 'maxLength?'],
      inputSchema: z.object({
        url: z
          .string()
          .min(8)
          .max(2048)
          .describe('要读取的完整公开网页地址（必须以 http:// 或 https:// 开头）'),
        maxLength: z
          .number()
          .int()
          .min(500)
          .max(15000)
          .optional()
          .describe('返回正文最大字符预算(500~15000)，默认 6500；长曲目表或长文可适当调大')
      }),
      run: async ({ url, maxLength = 6500 }, { abortSignal, managedSearchAuth }) => {
        const cfg = agentStore.getConfig()
        const res = await webSearchService.fetchPublicWebPage({
          url,
          maxLength,
          deepseekAuth: managedSearchAuth ?? resolveDeepSeekAuthFromConfig(cfg),
          signal: abortSignal
        })
        if (!res.ok) {
          return {
            llmOutput: res,
            summary: res.blockedByChallenge
              ? '目标网页存在人机验证门禁，已合规跳过'
              : `网页读取未成功：${res.error || '未知原因'}`
          }
        }
        const label = res.title ? `「${res.title.slice(0, 32)}」` : url.slice(0, 48)
        return {
          llmOutput: res,
          summary: `已提取网页 ${label} 正文（${res.charCount ?? 0} 字${res.truncated ? '，已截断' : ''}）`
        }
      }
    }
  ]
}

const MAX_DYNAMIC_PLUGIN_TOOLS = 48
const MAX_TOOLS_PER_PLUGIN = 16
const MAX_SKILLS_PER_PLUGIN = 16
const MAX_ALWAYS_ACTIVE_PLUGIN_SKILL_CHARS = 4000
const UNSAFE_SCHEMA_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

let cachedBuiltinToolNames: Set<string> | null = null

function getReservedBuiltinToolNames(): Set<string> {
  if (!cachedBuiltinToolNames) {
    cachedBuiltinToolNames = new Set(buildBuiltinToolSpecs().map((spec) => spec.name))
  }
  return cachedBuiltinToolNames
}

export function aiToolSchemaToZod(
  node: AIToolSchemaNode | undefined,
  depth = 0
): z.ZodTypeAny {
  if (!node || typeof node !== 'object' || depth > 8) {
    return z.record(z.string(), z.unknown())
  }

  let schema: z.ZodTypeAny

  if (Array.isArray(node.enum) && node.enum.length > 0 && node.type !== 'object' && node.type !== 'array') {
    if (
      node.type === 'string' &&
      node.enum.every((item): item is string => typeof item === 'string')
    ) {
      schema = z.enum(node.enum as [string, ...string[]])
    } else if (node.enum.length === 1) {
      schema = z.literal(node.enum[0] as string | number | boolean)
    } else {
      const literals = node.enum.map((val) => z.literal(val as string | number | boolean))
      schema = z.union(
        literals as unknown as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]
      )
    }
  } else {
    switch (node.type) {
      case 'string': {
        let s = z.string()
        if (typeof node.minLength === 'number' && Number.isSafeInteger(node.minLength)) {
          s = s.min(Math.max(0, node.minLength))
        }
        if (typeof node.maxLength === 'number' && Number.isSafeInteger(node.maxLength)) {
          s = s.max(Math.max(1, node.maxLength))
        }
        schema = s
        break
      }
      case 'integer':
      case 'number': {
        let n = z.number()
        if (node.type === 'integer') n = n.int()
        if (typeof node.minimum === 'number' && Number.isFinite(node.minimum)) {
          n = n.min(node.minimum)
        }
        if (typeof node.maximum === 'number' && Number.isFinite(node.maximum)) {
          n = n.max(node.maximum)
        }
        schema = n
        break
      }
      case 'boolean': {
        schema = z.boolean()
        break
      }
      case 'array': {
        let a = z.array(
          aiToolSchemaToZod(node.items as unknown as AIToolSchemaNode | undefined, depth + 1)
        )
        if (typeof node.minItems === 'number' && Number.isSafeInteger(node.minItems)) {
          a = a.min(Math.max(0, node.minItems))
        }
        if (typeof node.maxItems === 'number' && Number.isSafeInteger(node.maxItems)) {
          a = a.max(Math.max(1, node.maxItems))
        }
        schema = a
        break
      }
      case 'object':
      default: {
        const props =
          node.properties && typeof node.properties === 'object' && !Array.isArray(node.properties)
            ? (node.properties as unknown as Record<string, AIToolSchemaNode>)
            : {}
        const reqSet = new Set(Array.isArray(node.required) ? node.required : [])
        const shape: Record<string, z.ZodTypeAny> = {}
        for (const [key, propNode] of Object.entries(props)) {
          if (UNSAFE_SCHEMA_KEYS.has(key) || !propNode || typeof propNode !== 'object') continue
          let field = aiToolSchemaToZod(propNode, depth + 1)
          if (!reqSet.has(key)) {
            field = field.optional()
          }
          if (typeof propNode.description === 'string' && propNode.description.trim()) {
            field = field.describe(propNode.description.trim())
          }
          shape[key] = field
        }
        let obj: z.ZodTypeAny = z.object(shape)
        if (node.additionalProperties === true) {
          obj = (obj as z.ZodObject<any>).passthrough()
        }
        schema = obj
        break
      }
    }
  }

  if (typeof node.description === 'string' && node.description.trim()) {
    schema = schema.describe(node.description.trim())
  }

  return schema
}

function summarizeAiToolParameters(schema: AIToolInputSchema | undefined): string[] {
  if (!schema?.properties || typeof schema.properties !== 'object') return []
  const reqSet = new Set(Array.isArray(schema.required) ? schema.required : [])
  return Object.keys(schema.properties)
    .filter((key) => !UNSAFE_SCHEMA_KEYS.has(key))
    .slice(0, 12)
    .map((key) => (reqSet.has(key) ? key : `${key}?`))
}

function resolvePluginNamedToolIdentifier(
  requestedName: string,
  publicId: string,
  usedNames: Set<string>
): { toolName: string; collided: boolean } {
  const normalized = String(requestedName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+$/, '')
    .slice(0, 64)

  const candidate = normalized.length >= 2 ? normalized : `plugin_tool_${usedNames.size}`
  if (!usedNames.has(candidate)) {
    return { toolName: candidate, collided: false }
  }

  const prefix = (sanitizeToolSegment(publicId).toLowerCase() || 'plugin').replace(/^[^a-z]+/, 'p_')
  let namespaced = `${prefix}__${candidate}`.slice(0, 64).replace(/_+$/, '')
  if (!namespaced || usedNames.has(namespaced)) {
    const suffix = `_${usedNames.size}`
    namespaced = `${(namespaced || 'plugin_tool').slice(0, 64 - suffix.length)}${suffix}`
  }
  return { toolName: namespaced, collided: true }
}

function buildDynamicPluginToolResolution(
  reservedBuiltinNames?: ReadonlySet<string>
): {
  specs: InternalToolSpec[]
  toolNameMapByPlugin: Map<string, Map<string, string>>
} {
  const specs: InternalToolSpec[] = []
  const toolNameMapByPlugin = new Map<string, Map<string, string>>()
  let snapshot: any[] = []
  try {
    snapshot = pluginService.snapshotPlugins()
  } catch {
    return { specs, toolNameMapByPlugin }
  }

  const usedNames = new Set<string>(reservedBuiltinNames ?? getReservedBuiltinToolNames())

  for (const item of snapshot) {
    if (!item?.enabled || !item?.descriptor) continue
    const pluginId: string = item.pluginId
    const publicId: string = item.descriptor.id || pluginId
    const pluginName: string =
      item.pluginInfo?.name || item.descriptor.name || item.pluginName || publicId

    let pluginToolCount = 0
    const pluginToolMap = new Map<string, string>()
    toolNameMapByPlugin.set(pluginId, pluginToolMap)

    let host: any = null
    try {
      host = pluginService.getPluginById(pluginId)
    } catch {
      host = null
    }
    const coveredActions = new Set<string>()

    // 1. First-class v3 named & typed AI Tools (`provides.aiTools` validated & served by PluginCore)
    const activeAiTools: any[] =
      host && !host.isDisabled?.() && typeof host.listActiveAiTools === 'function'
        ? host.listActiveAiTools()
        : []

    for (const aiTool of activeAiTools) {
      if (specs.length >= MAX_DYNAMIC_PLUGIN_TOOLS || pluginToolCount >= MAX_TOOLS_PER_PLUGIN) {
        break
      }
      if (!aiTool?.id || !aiTool?.name) continue
      const cleanTitle = typeof aiTool.title === 'string' ? aiTool.title.trim() : ''
      const cleanDesc = typeof aiTool.description === 'string' ? aiTool.description.trim() : ''
      if (!cleanTitle || !cleanDesc) continue

      if (typeof aiTool.action === 'string' && aiTool.action) {
        coveredActions.add(aiTool.action)
      }

      const { toolName } = resolvePluginNamedToolIdentifier(aiTool.name, publicId, usedNames)
      usedNames.add(toolName)
      pluginToolCount++
      pluginToolMap.set(aiTool.id, toolName)
      pluginToolMap.set(aiTool.name, toolName)

      const risk: ToolRiskLevel =
        aiTool.risk === 'read' || aiTool.risk === 'destructive' ? aiTool.risk : 'mutate'
      const defaultPolicy: ToolApprovalPolicy =
        risk === 'destructive'
          ? 'confirm'
          : aiTool.confirmation === 'confirm'
            ? 'confirm'
            : 'auto'

      const exampleHint =
        Array.isArray(aiTool.examples) && aiTool.examples.length > 0
          ? ` 适用示例：${aiTool.examples
              .slice(0, 3)
              .map((ex: unknown) => String(ex).trim())
              .filter(Boolean)
              .join(' / ')}`
          : ''

      const displayTitle = `${pluginName} · ${cleanTitle}`
      const fullDescription = `[插件「${pluginName}」(${publicId})] ${cleanDesc}${exampleHint}`

      specs.push({
        name: toolName,
        title: displayTitle,
        description: fullDescription,
        category: 'plugin',
        risk,
        defaultPolicy,
        source: 'plugin',
        pluginId,
        pluginName,
        parameterSummary: summarizeAiToolParameters(aiTool.inputSchema),
        inputSchema: aiToolSchemaToZod(aiTool.inputSchema),
        run: async (rawInput, { abortSignal }) => {
          const currentHost = pluginService.getPluginById(pluginId)
          if (!currentHost || currentHost.isDisabled()) {
            throw new Error(`插件「${pluginName}」当前未运行或已被禁用`)
          }
          const safeArgs =
            rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput) ? rawInput : {}
          const result = await currentHost.invokeAiTool(
            aiTool.id,
            safeArgs,
            abortSignal ?? AbortSignal.timeout(25_000)
          )
          return {
            llmOutput: result ?? { executed: true, plugin: pluginName, tool: toolName },
            summary: `已执行「${displayTitle}」`
          }
        }
      })
    }

    // 2. Backward-compatible fallback for v2/v3 `provides.actions` not already exposed as named `aiTools`
    const actions: any[] = Array.isArray(item.descriptor.actions) ? item.descriptor.actions : []
    for (const action of actions) {
      if (specs.length >= MAX_DYNAMIC_PLUGIN_TOOLS || pluginToolCount >= MAX_TOOLS_PER_PLUGIN) {
        break
      }
      if (!action?.id || coveredActions.has(action.id) || isInternalPluginAction(action.id, item.descriptor)) {
        continue
      }
      const cleanTitle = typeof action.title === 'string' ? action.title.trim() : ''
      const cleanDesc = typeof action.description === 'string' ? action.description.trim() : ''
      if (!cleanTitle || !cleanDesc) continue

      let toolName = `plugin_action__${sanitizeToolSegment(publicId)}__${sanitizeToolSegment(action.id)}`
      if (usedNames.has(toolName)) {
        toolName = `${toolName}_${usedNames.size}`
      }
      usedNames.add(toolName)
      pluginToolCount++

      const actionTitle = `${pluginName} · ${cleanTitle}`
      const actionDesc = `调用插件「${pluginName}」(${publicId}) 的功能「${cleanTitle}」：${cleanDesc}`

      specs.push({
        name: toolName,
        title: actionTitle,
        description: actionDesc,
        category: 'plugin',
        risk: 'mutate',
        defaultPolicy: 'auto',
        source: 'plugin',
        pluginId,
        pluginName,
        parameterSummary: ['input?'],
        inputSchema: z.object({
          input: z
            .record(z.string(), z.unknown())
            .optional()
            .describe('传递给该插件动作的 JSON 参数对象（无参数可省略）')
        }),
        run: async ({ input = {} }, { abortSignal }) => {
          const currentHost = pluginService.getPluginById(pluginId)
          if (!currentHost || currentHost.isDisabled()) {
            throw new Error(`插件「${pluginName}」当前未运行或已被禁用`)
          }
          const result = await currentHost.invokeV2Action(
            action.id,
            input,
            abortSignal ?? AbortSignal.timeout(20_000)
          )
          return {
            llmOutput: result ?? { executed: true, plugin: pluginName, action: action.id },
            summary: `已使用插件能力「${actionTitle}」`
          }
        }
      })
    }
  }

  return { specs, toolNameMapByPlugin }
}

export function buildDynamicPluginToolSpecs(
  reservedBuiltinNames?: ReadonlySet<string>
): InternalToolSpec[] {
  return buildDynamicPluginToolResolution(reservedBuiltinNames).specs
}

export function collectActivePluginSkills(): AgentSkill[] {
  const skills: AgentSkill[] = []
  let snapshot: any[] = []
  try {
    snapshot = pluginService.snapshotPlugins()
  } catch {
    return skills
  }

  const { toolNameMapByPlugin } = buildDynamicPluginToolResolution()

  for (const item of snapshot) {
    if (!item?.enabled || !item?.descriptor) continue
    const pluginId: string = item.pluginId
    const publicId: string = item.descriptor.id || pluginId
    const pluginName: string =
      item.pluginInfo?.name || item.descriptor.name || item.pluginName || publicId

    let host: any = null
    try {
      host = pluginService.getPluginById(pluginId)
    } catch {
      host = null
    }
    if (!host || host.isDisabled?.() || typeof host.getAiSkills !== 'function') continue

    let rawSkills: any[] = []
    try {
      rawSkills = host.getAiSkills()
    } catch {
      rawSkills = []
    }
    if (!Array.isArray(rawSkills) || rawSkills.length === 0) continue

    const toolMap = toolNameMapByPlugin.get(pluginId)
    let count = 0
    for (const raw of rawSkills) {
      if (count >= MAX_SKILLS_PER_PLUGIN) break
      if (!raw || typeof raw.id !== 'string' || !raw.id.trim()) continue
      if (typeof raw.name !== 'string' || !raw.name.trim()) continue
      if (typeof raw.content !== 'string' || !raw.content.trim()) continue

      const associatedTools: string[] = Array.isArray(raw.tools)
        ? [
            ...new Set<string>(
              raw.tools
                .map((ref: unknown): string => {
                  const key = String(ref || '').trim()
                  const resolved = key ? (toolMap?.get(key) ?? key) : ''
                  return String(resolved)
                })
                .filter(Boolean)
            )
          ]
        : []

      const content = raw.content.trim()
      // Prevent oversized plugin skills from flooding every single chat turn's system prompt
      const alwaysActive =
        raw.alwaysActive === true && content.length <= MAX_ALWAYS_ACTIVE_PLUGIN_SKILL_CHARS

      skills.push({
        id: `plugin:${publicId}:${raw.id.trim()}`,
        name: raw.name.trim().slice(0, 120),
        description: String(raw.description || raw.name).trim().slice(0, 512),
        icon: 'puzzle',
        builtin: false,
        source: 'plugin',
        pluginId,
        pluginPublicId: publicId,
        pluginName,
        associatedTools,
        enabled: true,
        alwaysActive,
        triggers: Array.isArray(raw.triggers)
          ? raw.triggers
              .map((t: unknown) => String(t || '').trim())
              .filter(Boolean)
              .slice(0, 24)
          : [],
        examples: Array.isArray(raw.examples)
          ? raw.examples
              .map((ex: unknown) => String(ex || '').trim())
              .filter(Boolean)
              .slice(0, 8)
          : [],
        content
      })
      count++
    }
  }

  return skills
}

agentStore.registerExternalSkillProvider(collectActivePluginSkills)

export function resolveEffectivePolicy(
  spec: Pick<InternalToolSpec, 'name' | 'defaultPolicy'>,
  config: AgentConfig
): ToolApprovalPolicy {
  const override = config.toolPolicies?.[spec.name]
  if (override === 'auto' || override === 'confirm' || override === 'disabled') {
    return override
  }
  return spec.defaultPolicy
}

export function listAllToolDescriptors(config: AgentConfig): AgentToolDescriptor[] {
  const builtinSpecs = buildBuiltinToolSpecs()
  const builtinNames = new Set(builtinSpecs.map((spec) => spec.name))
  const allSpecs = [...builtinSpecs, ...buildDynamicPluginToolSpecs(builtinNames)]
  return allSpecs.map((spec) => ({
    name: spec.name,
    title: spec.title,
    description: spec.description,
    category: spec.category,
    risk: spec.risk,
    defaultPolicy: spec.defaultPolicy,
    effectivePolicy: resolveEffectivePolicy(spec, config),
    source: spec.source,
    pluginId: spec.pluginId,
    pluginName: spec.pluginName,
    parameterSummary: spec.parameterSummary
  }))
}

export function createExecutableToolSet(
  config: AgentConfig,
  callbacks: ToolRuntimeCallbacks
): {
  tools: ToolSet
  specsByName: Map<string, InternalToolSpec>
} {
  const builtinSpecs = buildBuiltinToolSpecs(callbacks)
  const builtinNames = new Set(builtinSpecs.map((spec) => spec.name))
  const allSpecs = [...builtinSpecs, ...buildDynamicPluginToolSpecs(builtinNames)]
  const tools: ToolSet = {}
  const specsByName = new Map<string, InternalToolSpec>()

  for (const spec of allSpecs) {
    const policy = resolveEffectivePolicy(spec, config)
    if (policy === 'disabled') continue
    specsByName.set(spec.name, spec)

    tools[spec.name] = tool({
      description: spec.description,
      inputSchema: spec.inputSchema,
      execute: async (rawInput: any, execOptions) => {
        const toolCallId = execOptions.toolCallId
        const abortSignal = execOptions.abortSignal
        const safeArgs =
          rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)
            ? (rawInput as Record<string, unknown>)
            : {}

        callbacks.onToolStart?.({
          toolCallId,
          spec,
          args: safeArgs
        })

        const latestPolicy = resolveEffectivePolicy(spec, agentStore.getConfig())
        if (latestPolicy === 'confirm' && callbacks.requestApproval) {
          const decision = await callbacks.requestApproval({
            toolCallId,
            spec,
            args: safeArgs,
            signal: abortSignal
          })
          if (decision === 'denied') {
            const deniedMsg = `用户拒绝执行操作「${spec.title}」，请尊重用户意愿并自然回应。`
            callbacks.onToolFinish?.({
              toolCallId,
              spec,
              status: 'denied',
              summary: '已取消执行该操作',
              error: deniedMsg
            })
            return {
              approved: false,
              message: deniedMsg
            }
          }
        }

        try {
          const outcome = await spec.run(safeArgs, { abortSignal, toolCallId })
          callbacks.onToolFinish?.({
            toolCallId,
            spec,
            status: 'completed',
            summary: outcome.summary,
            result: outcome.llmOutput,
            tracks: outcome.tracks
          })
          return outcome.llmOutput
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          callbacks.onToolFinish?.({
            toolCallId,
            spec,
            status: 'error',
            error: message
          })
          return {
            ok: false,
            error: message
          }
        }
      }
    })
  }

  return { tools, specsByName }
}
