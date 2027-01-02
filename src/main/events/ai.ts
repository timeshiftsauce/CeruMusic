import { BrowserWindow, ipcMain, shell } from 'electron'
import { CeruAgentService } from '../services/agent/CeruAgentService'
import { agentStore } from '../services/agent/AgentStore'
import { listProviderModels } from '../services/agent/ModelCatalog'
import { getModelReasoningProfile } from '../services/agent/ModelRegistry'
import {
  cancelPluginAiDialogStream,
  getPluginAiStatus,
  sanitizePluginAiError,
  startPluginAiDialogStream
} from '../services/agent/PluginAiService'
import pluginService from '../services/plugin'
import type {
  AgentApprovalDecision,
  AgentConfig,
  AgentLiveContextSnapshot,
  AgentSkillInput,
  AgentUserInputSubmission,
  RendererToolInvokeResponse,
  ToolApprovalPolicy
} from '@common/agent/types'

let agentServiceInstance: CeruAgentService | null = null
let handlersRegistered = false

export default function aiEvents(mainWindow: BrowserWindow) {
  const resolveWindow = () => {
    if (mainWindow && !mainWindow.isDestroyed()) return mainWindow
    return BrowserWindow.getAllWindows().find((w) => !w.isDestroyed()) ?? null
  }

  if (!agentServiceInstance) {
    agentServiceInstance = new CeruAgentService(resolveWindow)
  } else {
    agentServiceInstance.setMainWindowGetter(resolveWindow)
  }

  if (handlersRegistered) return
  handlersRegistered = true

  const service = agentServiceInstance

  // ==================== Config & Provider Testing ====================
  ipcMain.handle('agent:get-config', () => {
    return agentStore.getConfig()
  })

  ipcMain.handle('agent:update-config', async (_, patch: Partial<AgentConfig>) => {
    const updated = await agentStore.updateConfig(patch)
    void pluginService.publishHostEvent('ai.changed', getPluginAiStatus(updated)).catch(() => {})
    return updated
  })

  ipcMain.handle(
    'agent:migrate-legacy-config',
    async (
      _,
      legacy: { provider?: string; apiKey?: string; baseURL?: string; model?: string }
    ) => {
      const migrated = await agentStore.migrateLegacyConfigIfNeeded(legacy)
      void pluginService.publishHostEvent('ai.changed', getPluginAiStatus(migrated)).catch(() => {})
      return migrated
    }
  )

  ipcMain.handle('agent:test-connection', async (_, draft?: Partial<AgentConfig>) => {
    return service.testConnection(draft)
  })

  ipcMain.handle('agent:get-reasoning-profile', (_, draft?: Partial<AgentConfig>) => {
    const current = agentStore.getConfig()
    const provider = draft?.provider ?? current.provider
    const saved = provider === current.provider ? current : current.profiles?.[provider]
    return getModelReasoningProfile({
      provider,
      model: draft?.model ?? saved?.model ?? '',
      baseURL: draft?.baseURL ?? saved?.baseURL ?? ''
    })
  })

  // 实时模型列表：未传字段沿用已保存配置（设置页未保存的草稿也能查）
  ipcMain.handle(
    'agent:list-models',
    async (_, draft?: Partial<AgentConfig>, force?: boolean) => {
      const current = agentStore.getConfig()
      const provider = draft?.provider ?? current.provider
      const saved = provider === current.provider ? current : current.profiles?.[provider]
      return listProviderModels(
        {
          provider,
          apiKey: draft?.apiKey ?? saved?.apiKey ?? '',
          baseURL: draft?.baseURL ?? saved?.baseURL ?? ''
        },
        Boolean(force)
      )
    }
  )

  // ==================== Tools & Permission Governance ====================
  ipcMain.handle('agent:list-tools', () => {
    return service.listTools()
  })

  ipcMain.handle(
    'agent:set-tool-policy',
    async (_, toolName: string, policy: ToolApprovalPolicy | null) => {
      await agentStore.setToolPolicy(toolName, policy)
      return service.listTools()
    }
  )

  // ==================== Skills Management ====================
  ipcMain.handle('agent:list-skills', () => {
    return agentStore.listSkills()
  })

  ipcMain.handle('agent:save-skill', async (_, input: AgentSkillInput) => {
    return agentStore.saveCustomSkill(input)
  })

  ipcMain.handle('agent:toggle-skill', async (_, skillId: string, enabled: boolean) => {
    return agentStore.toggleSkill(skillId, enabled)
  })

  ipcMain.handle('agent:delete-skill', async (_, skillId: string) => {
    return agentStore.deleteCustomSkill(skillId)
  })

  // ==================== Sessions ====================
  ipcMain.handle('agent:list-sessions', () => {
    return agentStore.listSessions()
  })

  ipcMain.handle('agent:get-session', async (_, sessionId: string) => {
    return agentStore.getSession(sessionId)
  })

  ipcMain.handle('agent:create-session', async (_, title?: string) => {
    return agentStore.createSession(title)
  })

  ipcMain.handle('agent:delete-session', async (_, sessionId: string) => {
    return agentStore.deleteSession(sessionId)
  })

  ipcMain.handle('agent:clear-sessions', async () => {
    await agentStore.clearAllSessions()
    return []
  })

  // ==================== Dynamic Welcome Page Digest ====================
  ipcMain.handle(
    'agent:get-welcome',
    async (
      _,
      payload?: { liveContext?: AgentLiveContextSnapshot | null; force?: boolean }
    ) => {
      return service.getOrGenerateWelcomeDigest(
        payload?.liveContext ?? null,
        Boolean(payload?.force)
      )
    }
  )

  // ==================== Chat Execution, Approval & Renderer Tool Bridge ====================
  ipcMain.handle(
    'agent:send-message',
    async (
      event,
      payload: {
        sessionId?: string
        prompt: string
        liveContext?: AgentLiveContextSnapshot | null
        authToken?: string
        apiBaseUrl?: string
        managedModelName?: string
        managedSearchEnabled?: boolean
      }
    ) => {
      return service.runChatTurn({
        sender: event.sender,
        sessionId: payload.sessionId,
        prompt: payload.prompt,
        liveContext: payload.liveContext,
        authToken: payload.authToken,
        apiBaseUrl: payload.apiBaseUrl,
        managedModelName: payload.managedModelName,
        managedSearchEnabled: payload.managedSearchEnabled
      })
    }
  )

  ipcMain.handle('agent:cancel-run', (_, runId?: string) => {
    service.cancelRun(runId)
    return { ok: true }
  })

  ipcMain.handle('agent:resolve-approval', async (_, decision: AgentApprovalDecision) => {
    return service.resolveApproval(decision)
  })

  ipcMain.handle('agent:resolve-user-input', (_, submission: AgentUserInputSubmission) => {
    return service.resolveUserInput(submission)
  })

  ipcMain.on('agent:renderer-tool-response', (_, payload: RendererToolInvokeResponse) => {
    service.handleRendererToolResponse(payload)
  })

  ipcMain.handle('agent:open-external', async (_, rawUrl: unknown) => {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false
    try {
      const parsed = new URL(rawUrl.trim())
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
      await shell.openExternal(parsed.toString())
      return true
    } catch {
      return false
    }
  })

  // ==================== Backward-compatible `ai-ask` & Plugin AI Dialog Stream ====================
  ipcMain.handle('ai-ask', async (_, prompt: string) => {
    try {
      return await service.generateSimpleText(prompt)
    } catch (error) {
      throw new Error(sanitizePluginAiError(error))
    }
  })

  ipcMain.handle(
    'ai:plugin-dialog-start',
    (
      event,
      payload: {
        streamId?: string
        prompt: string
        system?: string
        temperature?: number
        maxOutputChars?: number
      }
    ) => {
      return startPluginAiDialogStream(event.sender, payload)
    }
  )

  ipcMain.handle('ai:plugin-dialog-cancel', (_, streamId: string) => {
    if (typeof streamId === 'string' && streamId) {
      cancelPluginAiDialogStream(streamId)
    }
    return { ok: true }
  })
}
