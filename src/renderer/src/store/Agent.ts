import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { Router } from 'vue-router'
import { desktopBridge } from '@renderer/services/desktopBridge'
import { LocalUserDetailStore } from '@renderer/store/LocalUserDetail'
import { useFishWalletStore } from '@renderer/store/FishWallet'
import { FISH_API_BASE_URL, USE_MOCK_FISH, acquireCeruAccessToken } from '@renderer/api/fishWallet'
import { MessagePlugin } from '@renderer/plugin/notifications'
import {
  clearXiaojiangUpgradeBadge,
  updateXiaojiangReturnHint
} from '@renderer/services/xiaojiangOnboarding'
import {
  collectAgentLiveContext,
  executeRendererAgentTool
} from '@renderer/services/agent/agentToolExecutor'
import {
  AGENT_PROVIDER_PRESETS,
  DEFAULT_AGENT_CONFIG,
  supportsReasoningControl,
  type AgentApprovalDecision,
  type AgentConfig,
  type AgentFollowUpSuggestion,
  type AgentInteractivePromptPayload,
  type AgentMessage,
  type AgentMessagePart,
  type AgentReasoningLevel,
  type AgentReasoningProfile,
  type AgentSessionSummary,
  type AgentSkill,
  type AgentSkillInput,
  type AgentStreamEvent,
  type AgentToolDescriptor,
  type AgentTrackPreview,
  type AgentUserInputAnswerItem,
  type AgentWelcomeDigest,
  type ToolApprovalPolicy
} from '@common/agent/types'

export type AgentPanelTab = 'chat' | 'skills' | 'tools' | 'settings'

export interface PendingApprovalItem {
  approvalId: string
  runId: string
  sessionId: string
  messageId: string
  toolCallId: string
  toolName: string
  title: string
  risk: string
  description: string
  args: Record<string, unknown>
}

export interface PendingPromptItem {
  promptId: string
  runId: string
  sessionId: string
  messageId: string
  toolCallId: string
  toolName: string
  title: string
  payload: AgentInteractivePromptPayload
}

export const useAgentStore = defineStore('ceru-agent', () => {
  // UI presentation states
  const drawerOpen = ref(false)
  watch(drawerOpen, updateXiaojiangReturnHint, { flush: 'sync' })
  const expandedStudio = ref(false)
  const activeTab = ref<AgentPanelTab>('chat')
  const showSessionDrawer = ref(false)
  const pendingComposerDraft = ref('')

  // Core data
  const config = ref<AgentConfig>({ ...DEFAULT_AGENT_CONFIG })
  const reasoningProfile = ref<AgentReasoningProfile>({
    supported: true,
    canDisable: true,
    efforts: ['low', 'high', 'max']
  })
  const tools = ref<AgentToolDescriptor[]>([])
  const skills = ref<AgentSkill[]>([])
  const sessions = ref<AgentSessionSummary[]>([])
  const currentSessionId = ref<string>('')
  const messages = ref<AgentMessage[]>([])
  const welcomeDigest = ref<AgentWelcomeDigest | null>(null)
  const isRefreshingWelcome = ref(false)

  // Runtime streaming states
  const isStreaming = ref(false)
  const activeRunId = ref<string>('')
  const pendingApprovals = ref<Record<string, PendingApprovalItem>>({})
  const pendingPrompts = ref<Record<string, PendingPromptItem>>({})
  const initialized = ref(false)
  const configReady = ref(false)
  let initPromise: Promise<void> | null = null

  let boundRouter: Router | null = null
  let unsubStream: (() => void) | null = null
  let unsubToolReq: (() => void) | null = null

  const isConfigured = computed(() => {
    if (config.value.enabled === false) return false
    if (config.value.routeMode === 'managed_proxy') {
      return Boolean(config.value.managedModelKey?.trim())
    }
    const preset = AGENT_PROVIDER_PRESETS[config.value.provider] ?? AGENT_PROVIDER_PRESETS.deepseek
    if (preset.requiresApiKey && !config.value.apiKey?.trim()) return false
    if (config.value.provider === 'custom' && (!config.value.baseURL?.trim() || !config.value.model?.trim())) {
      return false
    }
    return true
  })

  const currentProviderPreset = computed(
    () => AGENT_PROVIDER_PRESETS[config.value.provider] ?? AGENT_PROVIDER_PRESETS.deepseek
  )

  const enabledSkillsCount = computed(() => skills.value.filter((s) => s.enabled).length)
  const enabledToolsCount = computed(
    () => tools.value.filter((t) => t.effectivePolicy !== 'disabled').length
  )
  const pluginToolsCount = computed(() => tools.value.filter((t) => t.source === 'plugin').length)
  const pluginSkillsCount = computed(() => skills.value.filter((s) => s.source === 'plugin').length)

  const latestFollowUps = computed<AgentFollowUpSuggestion[]>(() => {
    for (let i = messages.value.length - 1; i >= 0; i--) {
      const m = messages.value[i]
      if (m.role === 'assistant') {
        return Array.isArray(m.followUps) ? m.followUps : []
      }
      if (m.role === 'user') break
    }
    return []
  })

  async function refreshWelcome(force = false): Promise<void> {
    if (!desktopBridge.api?.agent?.getWelcome) return
    if (isRefreshingWelcome.value && !force) return
    isRefreshingWelcome.value = true
    try {
      const liveContext = boundRouter ? collectAgentLiveContext(boundRouter) : null
      const digest = await desktopBridge.api.agent.getWelcome({ liveContext, force })
      if (digest && Array.isArray(digest.items) && digest.items.length > 0) {
        welcomeDigest.value = digest
      }
    } catch {
      // Keep previous or local fallback silently
    } finally {
      isRefreshingWelcome.value = false
    }
  }

  async function init(router: Router): Promise<void> {
    boundRouter = router
    if (initPromise) return initPromise
    if (initialized.value) return
    initialized.value = true

    initPromise = (async () => {
      const api = desktopBridge.api?.agent
      if (!api) {
        configReady.value = true
        return
      }

      // Migrate legacy userInfo.aiConfig / deepseekAPIkey into encrypted main vault once, then scrub plaintext
      try {
        const userStore = LocalUserDetailStore()
        const legacyCfg = userStore.userInfo?.aiConfig
        const legacyDeepseek = userStore.userInfo?.deepseekAPIkey
        if (legacyCfg?.apiKey) {
          config.value = await api.migrateLegacyConfig(legacyCfg)
          delete userStore.userInfo.aiConfig
          delete userStore.userInfo.deepseekAPIkey
        } else if (legacyDeepseek) {
          config.value = await api.migrateLegacyConfig({
            provider: 'deepseek',
            apiKey: legacyDeepseek
          })
          delete userStore.userInfo.deepseekAPIkey
        } else {
          config.value = await api.getConfig()
        }
      } catch (error) {
        console.warn('[Agent] 读取配置失败，使用默认配置:', error)
      } finally {
        configReady.value = true
      }

      const [toolsRes, skillsRes, sessionsRes] = await Promise.allSettled([
        api.listTools(),
        api.listSkills(),
        api.listSessions()
      ])
      if (toolsRes.status === 'fulfilled' && Array.isArray(toolsRes.value)) {
        tools.value = toolsRes.value
      }
      if (
        skillsRes.status === 'fulfilled' &&
        Array.isArray(skillsRes.value) &&
        skillsRes.value.length > 0
      ) {
        skills.value = skillsRes.value
      }
      if (sessionsRes.status === 'fulfilled' && Array.isArray(sessionsRes.value)) {
        sessions.value = sessionsRes.value
        if (sessionsRes.value.length > 0) {
          await selectSession(sessionsRes.value[0].id).catch(() => {})
        }
      }

      // Bind IPC listeners (dynamic import ensures Vite HMR updates to agentToolExecutor take effect immediately)
      unsubStream = api.onStreamEvent(handleStreamEvent)
      unsubToolReq = api.onRendererToolRequest(async (req) => {
        try {
          if (!boundRouter) throw new Error('Router 未就绪')
          const mod = await import('@renderer/services/agent/agentToolExecutor')
          const out = mod.toIpcCloneable(
            await mod.executeRendererAgentTool(req.toolName, req.args, boundRouter)
          )
          api.respondRendererTool({
            requestId: req.requestId,
            ok: true,
            result: out.result,
            summary: out.summary,
            tracks: out.tracks
          })
        } catch (error) {
          api.respondRendererTool({
            requestId: req.requestId,
            ok: false,
            error: error instanceof Error ? error.message : String(error)
          })
        }
      })

      desktopBridge.api.plugins?.onChanged?.(() => {
        void refreshTools()
        void refreshSkills()
      })

      // Warm welcome digest in background without blocking init
      void refreshWelcome(false)
    })()

    return initPromise
  }

  function dispose(): void {
    unsubStream?.()
    unsubStream = null
    unsubToolReq?.()
    unsubToolReq = null
    initialized.value = false
  }

  function toggleDrawer(tab?: AgentPanelTab): void {
    if (tab) {
      activeTab.value = tab
      drawerOpen.value = true
      clearXiaojiangUpgradeBadge()
      if (messages.value.length === 0) void refreshWelcome(false)
      return
    }
    drawerOpen.value = !drawerOpen.value
    if (drawerOpen.value) {
      clearXiaojiangUpgradeBadge()
      if (messages.value.length === 0) {
        void refreshWelcome(false)
      }
    }
  }

  function openDrawer(tab: AgentPanelTab = 'chat', studio = false): void {
    activeTab.value = tab
    if (studio) expandedStudio.value = true
    drawerOpen.value = true
    clearXiaojiangUpgradeBadge()
    void refreshTools()
    void refreshSkills()
    if (messages.value.length === 0) {
      void refreshWelcome(false)
    }
  }

  function closeDrawer(): void {
    drawerOpen.value = false
  }

  async function refreshTools(): Promise<void> {
    if (!desktopBridge.api?.agent) return
    tools.value = await desktopBridge.api.agent.listTools()
  }

  async function refreshSkills(): Promise<void> {
    if (!desktopBridge.api?.agent) return
    skills.value = await desktopBridge.api.agent.listSkills()
  }

  async function updateConfig(patch: Partial<AgentConfig>): Promise<AgentConfig> {
    const next = await desktopBridge.api.agent.updateConfig(patch)
    config.value = next
    configReady.value = true
    // Ensure no plaintext API keys remain in renderer localStorage
    const userStore = LocalUserDetailStore()
    if (userStore.userInfo) {
      delete userStore.userInfo.aiConfig
      delete userStore.userInfo.deepseekAPIkey
    }
    await refreshTools()
    if (isConfigured.value) {
      void refreshWelcome(false)
    }
    return next
  }

  async function testConnection(draft?: Partial<AgentConfig>) {
    return desktopBridge.api.agent.testConnection(draft)
  }

  async function listModels(draft?: Partial<AgentConfig>, force = false) {
    return desktopBridge.api.agent.listModels(draft, force)
  }

  let reasoningProfileSeq = 0
  async function refreshReasoningProfile(): Promise<void> {
    if (config.value.routeMode === 'managed_proxy') {
      const fishWallet = useFishWalletStore()
      const m = fishWallet.findModel(config.value.managedModelKey)
      reasoningProfile.value = m?.reasoningProfile ?? {
        supported: true,
        canDisable: true,
        efforts: ['low', 'high', 'max']
      }
      return
    }
    if (!supportsReasoningControl(config.value)) {
      reasoningProfile.value = { supported: false, canDisable: false, efforts: [] }
      return
    }
    if (!desktopBridge.api?.agent?.getReasoningProfile) return
    const seq = ++reasoningProfileSeq
    try {
      const profile = await desktopBridge.api.agent.getReasoningProfile({
        provider: config.value.provider,
        model: config.value.model,
        baseURL: config.value.baseURL
      })
      if (seq === reasoningProfileSeq && profile) {
        reasoningProfile.value = profile
      }
    } catch {
      // 保留当前兜底 profile
    }
  }

  watch(
    () =>
      [
        config.value.routeMode,
        config.value.managedModelKey,
        config.value.provider,
        config.value.model,
        config.value.baseURL
      ] as const,
    () => void refreshReasoningProfile(),
    { immediate: true }
  )

  /** 输入栏切换思考强度：乐观更新，不触发工具/欢迎页刷新（与 updateConfig 区分） */
  async function setReasoningLevel(level: AgentReasoningLevel): Promise<void> {
    const prev = config.value.reasoningLevel
    config.value = { ...config.value, reasoningLevel: level }
    try {
      config.value = await desktopBridge.api.agent.updateConfig({ reasoningLevel: level })
    } catch (error) {
      config.value = { ...config.value, reasoningLevel: prev }
      throw error
    }
  }

  async function setToolPolicy(toolName: string, policy: ToolApprovalPolicy | null): Promise<void> {
    tools.value = await desktopBridge.api.agent.setToolPolicy(toolName, policy)
    config.value = await desktopBridge.api.agent.getConfig()
  }

  async function saveSkill(input: AgentSkillInput): Promise<void> {
    skills.value = await desktopBridge.api.agent.saveSkill(input)
  }

  async function toggleSkill(skillId: string, enabled: boolean): Promise<void> {
    skills.value = await desktopBridge.api.agent.toggleSkill(skillId, enabled)
    config.value = await desktopBridge.api.agent.getConfig()
  }

  async function deleteSkill(skillId: string): Promise<void> {
    skills.value = await desktopBridge.api.agent.deleteSkill(skillId)
  }

  async function selectSession(sessionId: string): Promise<void> {
    const detail = await desktopBridge.api.agent.getSession(sessionId)
    if (detail) {
      currentSessionId.value = detail.id
      messages.value = detail.messages
    }
  }

  async function startNewSession(title?: string): Promise<void> {
    if (isStreaming.value) {
      await stopGeneration()
    }
    const created = await desktopBridge.api.agent.createSession(title)
    currentSessionId.value = created.id
    messages.value = []
    sessions.value = await desktopBridge.api.agent.listSessions()
    activeTab.value = 'chat'
    void refreshWelcome(false)
  }

  function setComposerDraft(draft: string): void {
    pendingComposerDraft.value = draft
  }

  async function removeSession(sessionId: string): Promise<void> {
    sessions.value = await desktopBridge.api.agent.deleteSession(sessionId)
    if (currentSessionId.value === sessionId) {
      if (sessions.value.length > 0) {
        await selectSession(sessions.value[0].id)
      } else {
        currentSessionId.value = ''
        messages.value = []
      }
    }
  }

  async function clearAllSessions(): Promise<void> {
    await desktopBridge.api.agent.clearSessions()
    sessions.value = []
    currentSessionId.value = ''
    messages.value = []
  }

  async function sendPrompt(rawPrompt: string): Promise<void> {
    const prompt = rawPrompt.trim()
    if (!prompt || isStreaming.value) return

    if (!isConfigured.value) {
      activeTab.value = 'settings'
      return
    }

    // Optimistically append user message right away for zero-latency feel
    const optimisticUser: AgentMessage = {
      id: `local_u_${Date.now()}`,
      role: 'user',
      parts: [{ type: 'text', text: prompt }],
      createdAt: Date.now(),
      status: 'completed'
    }
    messages.value.push(optimisticUser)

    const isManaged = config.value.routeMode === 'managed_proxy'
    let authToken: string | undefined
    let apiBaseUrl: string | undefined
    let managedModelName: string | undefined
    let managedSearchEnabled: boolean | undefined
    if (isManaged) {
      const fishWallet = useFishWalletStore()
      fishWallet.ensureInitialized()
      const gate = fishWallet.preflightManagedTurn(config.value)
      if (gate) {
        messages.value.push({
          id: `local_gate_${Date.now()}`,
          role: 'assistant',
          parts: [],
          createdAt: Date.now(),
          status: 'error',
          errorCode: gate.code,
          error: gate.message
        })
        return
      }
      try {
        authToken = await acquireCeruAccessToken()
      } catch (err) {
        messages.value.push({
          id: `local_auth_${Date.now()}`,
          role: 'assistant',
          parts: [],
          createdAt: Date.now(),
          status: 'error',
          errorCode: 'UNAUTHENTICATED',
          error: err instanceof Error ? err.message : '登录状态已失效，请重新登录'
        })
        return
      }
      apiBaseUrl = USE_MOCK_FISH ? 'mock://fish' : FISH_API_BASE_URL
      managedModelName =
        fishWallet.findModel(config.value.managedModelKey)?.displayName ||
        config.value.managedModelName
      managedSearchEnabled = fishWallet.managedSearchEnabled
    }

    isStreaming.value = true

    try {
      const liveContext = boundRouter ? collectAgentLiveContext(boundRouter) : null
      const res = await desktopBridge.api.agent.sendMessage({
        sessionId: currentSessionId.value || undefined,
        prompt,
        liveContext,
        ...(isManaged ? { authToken, apiBaseUrl, managedModelName, managedSearchEnabled } : {})
      })
      currentSessionId.value = res.sessionId
      activeRunId.value = res.runId
    } catch (error) {
      isStreaming.value = false
      messages.value.push({
        id: `local_err_${Date.now()}`,
        role: 'assistant',
        parts: [],
        createdAt: Date.now(),
        status: 'error',
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  async function stopGeneration(): Promise<void> {
    if (!activeRunId.value && !isStreaming.value) return
    await desktopBridge.api.agent.cancelRun(activeRunId.value || undefined)
    isStreaming.value = false
    activeRunId.value = ''
    pendingApprovals.value = {}
    pendingPrompts.value = {}
  }

  async function decideApproval(
    toolCallId: string,
    decision: AgentApprovalDecision['decision']
  ): Promise<void> {
    const item = pendingApprovals.value[toolCallId]
    if (!item) return
    delete pendingApprovals.value[toolCallId]

    // Update UI status immediately
    const msg = messages.value.find((m) => m.id === item.messageId)
    const part = msg?.parts.find(
      (p): p is Extract<AgentMessagePart, { type: 'tool-call' }> =>
        p.type === 'tool-call' && p.toolCallId === toolCallId
    )
    if (part) {
      part.status = decision === 'deny' ? 'denied' : 'running'
    }

    await desktopBridge.api.agent.resolveApproval({
      approvalId: item.approvalId,
      decision
    })

    if (decision === 'approve-always') {
      await refreshTools()
    }
  }

  async function submitUserInput(
    toolCallId: string,
    payload: {
      action: 'submit' | 'skip'
      answers?: Record<string, AgentUserInputAnswerItem>
    }
  ): Promise<void> {
    const item = pendingPrompts.value[toolCallId]
    if (!item) return
    delete pendingPrompts.value[toolCallId]

    const msg = messages.value.find((m) => m.id === item.messageId)
    const part = msg?.parts.find(
      (p): p is Extract<AgentMessagePart, { type: 'tool-call' }> =>
        p.type === 'tool-call' && p.toolCallId === toolCallId
    )
    if (part) {
      part.status = 'running'
    }

    await desktopBridge.api.agent.resolveUserInput({
      promptId: item.promptId,
      action: payload.action,
      answers: payload.answers
    })
  }

  function ensureAssistantMessage(
    messageId: string,
    activeSkills?: Array<{ id: string; name: string }>
  ): AgentMessage {
    let found = messages.value.find((m) => m.id === messageId)
    if (!found) {
      found = {
        id: messageId,
        role: 'assistant',
        parts: [],
        activeSkills,
        createdAt: Date.now(),
        status: 'streaming'
      }
      messages.value.push(found)
    }
    return found
  }

  function handleStreamEvent(event: AgentStreamEvent): void {
    switch (event.type) {
      case 'turn-start': {
        activeRunId.value = event.runId
        currentSessionId.value = event.sessionId
        isStreaming.value = true
        ensureAssistantMessage(event.messageId, event.activeSkills)
        break
      }

      case 'text-delta': {
        if (event.sessionId !== currentSessionId.value) return
        const msg = ensureAssistantMessage(event.messageId)
        const last = msg.parts[msg.parts.length - 1]
        if (last && last.type === 'text') {
          last.text += event.delta
        } else {
          msg.parts.push({ type: 'text', text: event.delta })
        }
        break
      }

      case 'reasoning-delta': {
        if (event.sessionId !== currentSessionId.value) return
        const msg = ensureAssistantMessage(event.messageId)
        const last = msg.parts[msg.parts.length - 1]
        const now = Date.now()
        if (last && last.type === 'reasoning') {
          last.text += event.delta
          last.endedAt = now
        } else {
          msg.parts.push({ type: 'reasoning', text: event.delta, startedAt: now, endedAt: now })
        }
        break
      }

      case 'tool-call-start': {
        if (event.sessionId !== currentSessionId.value) return
        const msg = ensureAssistantMessage(event.messageId)
        const existing = msg.parts.find(
          (p) => p.type === 'tool-call' && p.toolCallId === event.toolCallId
        )
        if (!existing) {
          msg.parts.push({
            type: 'tool-call',
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            title: event.title,
            category: event.category,
            risk: event.risk,
            source: event.source,
            pluginName: event.pluginName,
            args: event.args,
            status: 'running',
            startedAt: Date.now()
          })
        }
        break
      }

      case 'tool-approval-required': {
        pendingApprovals.value[event.toolCallId] = {
          approvalId: event.approvalId,
          runId: event.runId,
          sessionId: event.sessionId,
          messageId: event.messageId,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          title: event.title,
          risk: event.risk,
          description: event.description,
          args: event.args
        }
        if (event.sessionId === currentSessionId.value) {
          const msg = ensureAssistantMessage(event.messageId)
          const part = msg.parts.find(
            (p): p is Extract<AgentMessagePart, { type: 'tool-call' }> =>
              p.type === 'tool-call' && p.toolCallId === event.toolCallId
          )
          if (part) part.status = 'awaiting-approval'
        }
        break
      }

      case 'tool-input-required': {
        pendingPrompts.value[event.toolCallId] = {
          promptId: event.promptId,
          runId: event.runId,
          sessionId: event.sessionId,
          messageId: event.messageId,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          title: event.title,
          payload: event.payload
        }
        if (event.sessionId === currentSessionId.value) {
          const msg = ensureAssistantMessage(event.messageId)
          const part = msg.parts.find(
            (p): p is Extract<AgentMessagePart, { type: 'tool-call' }> =>
              p.type === 'tool-call' && p.toolCallId === event.toolCallId
          )
          if (part) part.status = 'awaiting-input'
        }
        break
      }

      case 'tool-call-result': {
        delete pendingApprovals.value[event.toolCallId]
        delete pendingPrompts.value[event.toolCallId]
        if (
          event.toolName === 'memory_preference_manage' &&
          event.status === 'completed' &&
          desktopBridge.api?.agent?.getConfig
        ) {
          void desktopBridge.api.agent.getConfig().then((cfg) => {
            if (cfg) config.value = cfg
          })
        }
        if (event.sessionId !== currentSessionId.value) return
        const msg = ensureAssistantMessage(event.messageId)
        const part = msg.parts.find(
          (p): p is Extract<AgentMessagePart, { type: 'tool-call' }> =>
            p.type === 'tool-call' && p.toolCallId === event.toolCallId
        )
        if (part) {
          part.status = event.status
          part.summary = event.summary
          part.result = event.result
          part.tracks = event.tracks
          part.error = event.error
          part.completedAt = event.completedAt
        }
        break
      }

      case 'session-updated': {
        const idx = sessions.value.findIndex((s) => s.id === event.session.id)
        if (idx >= 0) {
          sessions.value.splice(idx, 1)
        }
        sessions.value.unshift(event.session)
        break
      }

      case 'turn-suggestions': {
        if (event.sessionId !== currentSessionId.value) return
        const msg = messages.value.find((m) => m.id === event.messageId)
        if (msg) {
          msg.followUps = event.followUps
        }
        break
      }

      case 'turn-usage': {
        if (event.sessionId !== currentSessionId.value) return
        const isToolOnlyBilling =
          event.usage.inputTokens === 0 && event.usage.outputTokens === 0
        if (!isToolOnlyBilling) {
          const msg = messages.value.find((m) => m.id === event.messageId)
          if (msg) {
            msg.usageMeta = event.usage
          }
        }
        useFishWalletStore().applyUsageSettlement(event.usage)
        break
      }

      case 'turn-finish': {
        if (activeRunId.value === event.runId) {
          isStreaming.value = false
          activeRunId.value = ''
        }
        pendingApprovals.value = {}
        pendingPrompts.value = {}
        if (event.sessionId === currentSessionId.value) {
          const msg = ensureAssistantMessage(event.messageId)
          msg.status = event.status
          if (event.errorCode) {
            msg.errorCode = event.errorCode
          }
          if (event.error) {
            msg.error = event.error
            if (!event.errorCode) {
              MessagePlugin.error(event.error)
            }
          }
        }
        break
      }
    }
  }

  /** Play a track directly from a track preview card inside a chat tool result */
  async function playPreviewTrack(track: AgentTrackPreview): Promise<void> {
    if (!track.songmid || !track.source) return
    // Search exact song in queue first, or fetch quick search match via musicSdk
    const userStore = LocalUserDetailStore()
    let found = userStore.list.find(
      (s) => String(s.songmid) === String(track.songmid) && s.source === track.source
    )
    if (!found) {
      try {
        const res = await desktopBridge.api.music.requestSdk('search', {
          source: track.source,
          keyword: `${track.name} ${track.singer}`.trim(),
          page: 1,
          limit: 8
        })
        const list = Array.isArray(res?.list) ? res.list : []
        found =
          list.find((item: any) => String(item.songmid) === String(track.songmid)) || list[0]
      } catch {
        // fallback minimal track
      }
    }
    if (found && boundRouter) {
      await executeRendererAgentTool('player_play_tracks', { songs: [found] }, boundRouter)
    }
  }

  async function openExternalLink(url: string): Promise<void> {
    if (!url) return
    const handled = await desktopBridge.api?.agent?.openExternal?.(url).catch(() => false)
    if (!handled) {
      window.open(url, '_blank', 'noopener,noreferrer')
    }
  }

  return {
    drawerOpen,
    expandedStudio,
    activeTab,
    showSessionDrawer,
    pendingComposerDraft,
    config,
    reasoningProfile,
    configReady,
    tools,
    skills,
    sessions,
    currentSessionId,
    messages,
    welcomeDigest,
    isRefreshingWelcome,
    latestFollowUps,
    isStreaming,
    activeRunId,
    pendingApprovals,
    pendingPrompts,
    isConfigured,
    currentProviderPreset,
    enabledSkillsCount,
    enabledToolsCount,
    pluginToolsCount,
    pluginSkillsCount,
    init,
    dispose,
    toggleDrawer,
    openDrawer,
    closeDrawer,
    refreshTools,
    refreshSkills,
    refreshWelcome,
    updateConfig,
    testConnection,
    listModels,
    setReasoningLevel,
    setToolPolicy,
    saveSkill,
    toggleSkill,
    deleteSkill,
    selectSession,
    startNewSession,
    setComposerDraft,
    removeSession,
    clearAllSessions,
    sendPrompt,
    stopGeneration,
    decideApproval,
    submitUserInput,
    playPreviewTrack,
    openExternalLink
  }
})
