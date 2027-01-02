import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { app, safeStorage } from 'electron'
import { getAppDirPath } from '../../utils/path'
import {
  AGENT_PROVIDER_PRESETS,
  DEFAULT_AGENT_CONFIG,
  type AgentConfig,
  type AgentFollowUpSuggestion,
  type AgentMessage,
  type AgentProviderId,
  type AgentReasoningLevel,
  AGENT_REASONING_LEVELS,
  type AgentSession,
  type AgentSessionSummary,
  type AgentSkill,
  type AgentSkillInput,
  type AgentWelcomeDigest,
  type ToolApprovalPolicy
} from '@common/agent/types'
import { parseSkillMarkdown, serializeSkillMarkdown } from '@common/agent/skillMarkdown'

type AgentProviderProfile = {
  apiKey?: string
  baseURL?: string
  model?: string
}

const MAX_SESSIONS = 60
const MAX_MESSAGES_PER_SESSION = 120
const SAFE_PREFIX = 'enc:safe:v1:'
const AES_PREFIX = 'enc:aes256gcm:v1:'

function isValidProvider(value: unknown): value is AgentProviderId {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(AGENT_PROVIDER_PRESETS, value)
  )
}

/**
 * DeepSeek 官方已下线 deepseek-chat / deepseek-reasoner（见 Models & Pricing），
 * 旧配置自动迁到现役的 deepseek-flash（默认即思考模式，覆盖 reasoner 的语义）。
 */
const RETIRED_DEEPSEEK_MODELS = new Set(['deepseek-chat', 'deepseek-reasoner'])
function migrateRetiredModel(provider: AgentProviderId, model: string): string {
  if (provider === 'deepseek' && RETIRED_DEEPSEEK_MODELS.has(model)) {
    return AGENT_PROVIDER_PRESETS.deepseek.defaultModel
  }
  return model
}

function isEncryptedValue(val: string): boolean {
  return val.startsWith(SAFE_PREFIX) || val.startsWith(AES_PREFIX)
}

export class AgentStore {
  private readonly customBaseDir?: string
  private readonly customBuiltinSkillsDir?: string
  private configCache: AgentConfig | null = null
  private sessionIndexCache: AgentSessionSummary[] | null = null
  private welcomeDigestCache: AgentWelcomeDigest | null = null
  private localKeyCache: Buffer | null = null
  private legacySkillsMigrated = false
  private readonly externalSkillProviders = new Set<() => AgentSkill[]>()

  /**
   * Register a dynamic skill provider (e.g. enabled v3 plugins contributing `provides.aiSkills`).
   * Providers are isolated with try/catch so a faulty plugin can never break skill loading.
   */
  registerExternalSkillProvider(provider: () => AgentSkill[]): () => void {
    this.externalSkillProviders.add(provider)
    return () => {
      this.externalSkillProviders.delete(provider)
    }
  }

  private collectExternalSkills(): AgentSkill[] {
    const collected: AgentSkill[] = []
    const seenIds = new Set<string>()
    for (const provider of this.externalSkillProviders) {
      try {
        const items = provider()
        if (!Array.isArray(items)) continue
        for (const item of items) {
          if (!item || typeof item.id !== 'string' || !item.id.trim()) continue
          if (typeof item.name !== 'string' || !item.name.trim()) continue
          if (typeof item.content !== 'string' || !item.content.trim()) continue
          if (seenIds.has(item.id)) continue
          seenIds.add(item.id)
          collected.push(item)
        }
      } catch (error) {
        console.warn('[AgentStore] 读取扩展插件技能失败:', error)
      }
    }
    return collected
  }

  constructor(baseDir?: string, builtinSkillsDir?: string) {
    this.customBaseDir = baseDir
    this.customBuiltinSkillsDir = builtinSkillsDir
  }

  /** Resolve paths lazily after Electron app userData path is ready */
  private get rootDir(): string {
    return this.customBaseDir ?? path.join(getAppDirPath(), 'agent')
  }

  private get configFile(): string {
    return path.join(this.rootDir, 'config.json')
  }

  private get masterKeyFile(): string {
    return path.join(this.rootDir, '.vault.key')
  }

  /** User custom skills root: `<userData>/agent/skills/<skill-id>/SKILL.md` */
  get userSkillsDir(): string {
    return path.join(this.rootDir, 'skills')
  }

  /** Legacy JSON file path kept only for one-time automatic migration to `SKILL.md` directories */
  private get legacySkillsJsonFile(): string {
    return path.join(this.rootDir, 'skills.json')
  }

  private get welcomeFile(): string {
    return path.join(this.rootDir, 'welcome.json')
  }

  get trackVaultFile(): string {
    return path.join(this.rootDir, 'tracks-cache.json')
  }

  private get sessionsDir(): string {
    return path.join(this.rootDir, 'sessions')
  }

  private get sessionsIndexFile(): string {
    return path.join(this.sessionsDir, 'index.json')
  }

  private ensureDirs(): void {
    if (!fs.existsSync(this.sessionsDir)) {
      fs.mkdirSync(this.sessionsDir, { recursive: true })
    }
    if (!fs.existsSync(this.userSkillsDir)) {
      fs.mkdirSync(this.userSkillsDir, { recursive: true })
    }
  }

  /**
   * Windows-resilient atomic JSON writer:
   * writes to a temp file first, renames atomically, and falls back to direct overwrite
   * if Windows file indexer / antivirus momentarily locks rename.
   */
  private async writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
    this.ensureDirs()
    const payload = JSON.stringify(data, null, 2)
    const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
    try {
      await fsPromises.writeFile(tempPath, payload, { encoding: 'utf8', mode: 0o600 })
      await fsPromises.rename(tempPath, filePath)
    } catch {
      await fsPromises.writeFile(filePath, payload, { encoding: 'utf8', mode: 0o600 })
      await fsPromises.rm(tempPath, { force: true }).catch(() => {})
    }
  }

  private writeJsonSyncSafe(filePath: string, data: unknown): void {
    this.ensureDirs()
    const payload = JSON.stringify(data, null, 2)
    const tempPath = `${filePath}.${process.pid}.sync.tmp`
    try {
      fs.writeFileSync(tempPath, payload, { encoding: 'utf8', mode: 0o600 })
      fs.renameSync(tempPath, filePath)
    } catch {
      fs.writeFileSync(filePath, payload, { encoding: 'utf8', mode: 0o600 })
      try {
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath)
      } catch {}
    }
  }

  // ==================== Local Secret Encryption (OS safeStorage + AES-256-GCM fallback) ====================

  private canUseSafeStorage(): boolean {
    try {
      return Boolean(
        safeStorage &&
          typeof safeStorage.isEncryptionAvailable === 'function' &&
          safeStorage.isEncryptionAvailable() &&
          typeof safeStorage.encryptString === 'function' &&
          typeof safeStorage.decryptString === 'function'
      )
    } catch {
      return false
    }
  }

  private getOrCreateLocalAesKey(): Buffer {
    if (this.localKeyCache) return this.localKeyCache
    this.ensureDirs()
    try {
      if (fs.existsSync(this.masterKeyFile)) {
        const raw = fs.readFileSync(this.masterKeyFile)
        if (raw.length === 32) {
          this.localKeyCache = raw
          return raw
        }
      }
    } catch {}
    const generated = randomBytes(32)
    fs.writeFileSync(this.masterKeyFile, generated, { mode: 0o600 })
    this.localKeyCache = generated
    return generated
  }

  private encryptSecret(plain: string): string {
    const trimmed = plain.trim()
    if (!trimmed) return ''
    if (isEncryptedValue(trimmed)) return trimmed

    if (this.canUseSafeStorage()) {
      try {
        const buf = safeStorage.encryptString(trimmed)
        return `${SAFE_PREFIX}${buf.toString('base64')}`
      } catch {
        // Fallback to local AES-256-GCM if OS keyring rejects
      }
    }

    const key = this.getOrCreateLocalAesKey()
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const encrypted = Buffer.concat([cipher.update(trimmed, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return `${AES_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`
  }

  private decryptSecret(stored: unknown): { plain: string; wasPlaintext: boolean } {
    if (typeof stored !== 'string' || !stored.trim()) {
      return { plain: '', wasPlaintext: false }
    }
    const raw = stored.trim()

    if (raw.startsWith(SAFE_PREFIX)) {
      try {
        const payload = Buffer.from(raw.slice(SAFE_PREFIX.length), 'base64')
        return { plain: safeStorage.decryptString(payload).trim(), wasPlaintext: false }
      } catch (error) {
        console.warn('[AgentStore] safeStorage 解密密钥失败:', error)
        return { plain: '', wasPlaintext: false }
      }
    }

    if (raw.startsWith(AES_PREFIX)) {
      try {
        const [ivB64, tagB64, dataB64] = raw.slice(AES_PREFIX.length).split(':')
        if (!ivB64 || !tagB64 || !dataB64) return { plain: '', wasPlaintext: false }
        const key = this.getOrCreateLocalAesKey()
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'))
        decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
        const decrypted = Buffer.concat([
          decipher.update(Buffer.from(dataB64, 'base64')),
          decipher.final()
        ])
        return { plain: decrypted.toString('utf8').trim(), wasPlaintext: false }
      } catch (error) {
        console.warn('[AgentStore] AES 解密密钥失败:', error)
        return { plain: '', wasPlaintext: false }
      }
    }

    // Legacy plaintext key on disk -> return it and mark for immediate re-encryption
    return { plain: raw, wasPlaintext: true }
  }

  private serializeConfigForDisk(config: AgentConfig): Record<string, unknown> {
    const encryptedProfiles: Partial<Record<AgentProviderId, AgentProviderProfile>> = {}
    for (const [prov, prof] of Object.entries(config.profiles ?? {})) {
      if (!prof || !isValidProvider(prov)) continue
      encryptedProfiles[prov] = {
        apiKey: prof.apiKey ? this.encryptSecret(prof.apiKey) : '',
        baseURL: prof.baseURL,
        model: prof.model
      }
    }

    return {
      ...config,
      apiKey: config.apiKey ? this.encryptSecret(config.apiKey) : '',
      profiles: encryptedProfiles
    }
  }

  private deserializeConfigFromDisk(raw: Record<string, any>): {
    decrypted: Partial<AgentConfig>
    needsUpgradeSave: boolean
  } {
    let needsUpgradeSave = false
    const topKey = this.decryptSecret(raw?.apiKey)
    if (topKey.wasPlaintext) needsUpgradeSave = true

    const profiles: Partial<Record<AgentProviderId, AgentProviderProfile>> = {}
    if (raw?.profiles && typeof raw.profiles === 'object' && !Array.isArray(raw.profiles)) {
      for (const [prov, prof] of Object.entries(raw.profiles as Record<string, any>)) {
        if (!prof || !isValidProvider(prov)) continue
        const dec = this.decryptSecret(prof.apiKey)
        if (dec.wasPlaintext) needsUpgradeSave = true
        profiles[prov] = {
          apiKey: dec.plain,
          baseURL: typeof prof.baseURL === 'string' ? prof.baseURL : '',
          model: typeof prof.model === 'string' ? prof.model : ''
        }
      }
    }

    return {
      decrypted: {
        ...raw,
        apiKey: topKey.plain,
        profiles
      },
      needsUpgradeSave
    }
  }

  // ==================== Config Access & Mutation ====================

  getConfig(): AgentConfig {
    if (this.configCache) {
      return {
        ...this.configCache,
        profiles: { ...(this.configCache.profiles ?? {}) }
      }
    }
    this.ensureDirs()
    try {
      if (fs.existsSync(this.configFile)) {
        const diskJson = JSON.parse(fs.readFileSync(this.configFile, 'utf8'))
        const { decrypted, needsUpgradeSave } = this.deserializeConfigFromDisk(diskJson)
        const normalized = this.normalizeConfig(decrypted)
        this.configCache = normalized
        if (needsUpgradeSave) {
          this.writeJsonSyncSafe(this.configFile, this.serializeConfigForDisk(normalized))
        }
        return {
          ...normalized,
          profiles: { ...(normalized.profiles ?? {}) }
        }
      }
    } catch (error) {
      console.warn('[AgentStore] 读取配置失败，使用默认配置:', error)
    }
    this.configCache = this.normalizeConfig(DEFAULT_AGENT_CONFIG)
    return { ...this.configCache }
  }

  private normalizeConfig(raw: Partial<AgentConfig> | null | undefined): AgentConfig {
    const provider: AgentProviderId = isValidProvider(raw?.provider) ? raw.provider : 'deepseek'
    const preset = AGENT_PROVIDER_PRESETS[provider]
    const profiles: Partial<Record<AgentProviderId, AgentProviderProfile>> = {}

    if (raw?.profiles && typeof raw.profiles === 'object' && !Array.isArray(raw.profiles)) {
      for (const [prov, prof] of Object.entries(raw.profiles)) {
        if (!prof || !isValidProvider(prov)) continue
        profiles[prov] = {
          apiKey: typeof prof.apiKey === 'string' ? prof.apiKey.trim() : '',
          baseURL: typeof prof.baseURL === 'string' ? prof.baseURL.trim() : '',
          model: typeof prof.model === 'string' ? prof.model.trim() : ''
        }
      }
    }

    const profileForProvider = profiles[provider] ?? {}
    const rawTopKey = typeof raw?.apiKey === 'string' ? raw.apiKey.trim() : ''
    const apiKey = rawTopKey || profileForProvider.apiKey || ''
    const baseURL =
      typeof raw?.baseURL === 'string' && raw.baseURL.trim()
        ? raw.baseURL.trim()
        : profileForProvider.baseURL?.trim() || preset.defaultBaseURL
    const rawModel =
      typeof raw?.model === 'string' && raw.model.trim()
        ? raw.model.trim()
        : profileForProvider.model?.trim() || preset.defaultModel
    const model = migrateRetiredModel(provider, rawModel)

    profiles[provider] = { apiKey, baseURL, model }

    const toolPolicies: Record<string, ToolApprovalPolicy> = {}
    if (raw?.toolPolicies && typeof raw.toolPolicies === 'object') {
      for (const [key, val] of Object.entries(raw.toolPolicies)) {
        if (val === 'auto' || val === 'confirm' || val === 'disabled') {
          toolPolicies[key] = val
        }
      }
    }

    const disabledSkillIds = Array.isArray(raw?.disabledSkillIds)
      ? raw.disabledSkillIds.filter((id): id is string => typeof id === 'string')
      : []

    return {
      enabled: raw?.enabled !== false,
      routeMode: raw?.routeMode === 'managed_proxy' ? 'managed_proxy' : 'custom_byok',
      managedModelKey:
        typeof raw?.managedModelKey === 'string' && raw.managedModelKey.trim()
          ? raw.managedModelKey.trim().slice(0, 64)
          : DEFAULT_AGENT_CONFIG.managedModelKey,
      managedModelName:
        typeof raw?.managedModelName === 'string' && raw.managedModelName.trim()
          ? raw.managedModelName.trim().slice(0, 120)
          : DEFAULT_AGENT_CONFIG.managedModelName,
      provider,
      apiKey,
      baseURL,
      model,
      profiles,
      temperature:
        typeof raw?.temperature === 'number' && Number.isFinite(raw.temperature)
          ? Math.min(1.5, Math.max(0, raw.temperature))
          : DEFAULT_AGENT_CONFIG.temperature,
      reasoningLevel: AGENT_REASONING_LEVELS.includes(raw?.reasoningLevel as AgentReasoningLevel)
        ? (raw!.reasoningLevel as AgentReasoningLevel)
        : 'auto',
      maxSteps:
        typeof raw?.maxSteps === 'number' && Number.isFinite(raw.maxSteps)
          ? Math.min(25, Math.max(1, Math.round(raw.maxSteps)))
          : DEFAULT_AGENT_CONFIG.maxSteps,
      customInstructions:
        typeof raw?.customInstructions === 'string' ? raw.customInstructions.slice(0, 8000) : '',
      searxngUrl:
        typeof raw?.searxngUrl === 'string' ? raw.searxngUrl.trim().slice(0, 512) : '',
      toolPolicies,
      disabledSkillIds,
      includeLiveContext: raw?.includeLiveContext !== false,
      showTopbarEntry: raw?.showTopbarEntry !== false
    }
  }

  async updateConfig(patch: Partial<AgentConfig>): Promise<AgentConfig> {
    const current = this.getConfig()
    const mergedProfiles: Partial<Record<AgentProviderId, AgentProviderProfile>> = {
      ...(current.profiles ?? {}),
      ...(patch.profiles ?? {})
    }

    // Preserve current provider credentials before switching
    mergedProfiles[current.provider] = {
      apiKey: current.apiKey,
      baseURL: current.baseURL,
      model: current.model
    }

    const targetProvider: AgentProviderId = isValidProvider(patch.provider)
      ? patch.provider
      : current.provider
    const switchedProvider = targetProvider !== current.provider
    const savedTargetProfile = mergedProfiles[targetProvider] ?? {}
    const preset = AGENT_PROVIDER_PRESETS[targetProvider]

    const nextApiKey =
      patch.apiKey !== undefined
        ? patch.apiKey.trim()
        : switchedProvider
          ? (savedTargetProfile.apiKey ?? '')
          : current.apiKey

    const nextBaseURL =
      patch.baseURL !== undefined
        ? patch.baseURL.trim() || preset.defaultBaseURL
        : switchedProvider
          ? savedTargetProfile.baseURL || preset.defaultBaseURL
          : current.baseURL

    const nextModel =
      patch.model !== undefined
        ? patch.model.trim() || preset.defaultModel
        : switchedProvider
          ? savedTargetProfile.model || preset.defaultModel
          : current.model

    mergedProfiles[targetProvider] = {
      apiKey: nextApiKey,
      baseURL: nextBaseURL,
      model: nextModel
    }

    const next: AgentConfig = {
      ...this.normalizeConfig({
        ...current,
        ...patch,
        provider: targetProvider,
        apiKey: nextApiKey,
        baseURL: nextBaseURL,
        model: nextModel,
        profiles: mergedProfiles,
        toolPolicies: patch.toolPolicies ?? current.toolPolicies,
        disabledSkillIds: patch.disabledSkillIds ?? current.disabledSkillIds
      }),
      apiKey: nextApiKey
    }
    if (next.profiles) {
      next.profiles[targetProvider] = {
        apiKey: nextApiKey,
        baseURL: next.baseURL,
        model: next.model
      }
    }

    this.configCache = next
    await this.writeJsonAtomic(this.configFile, this.serializeConfigForDisk(next))
    return {
      ...next,
      profiles: { ...(next.profiles ?? {}) }
    }
  }

  async setToolPolicy(toolName: string, policy: ToolApprovalPolicy | null): Promise<AgentConfig> {
    const current = this.getConfig()
    const nextPolicies = { ...current.toolPolicies }
    if (policy === null) {
      delete nextPolicies[toolName]
    } else {
      nextPolicies[toolName] = policy
    }
    return this.updateConfig({ toolPolicies: nextPolicies })
  }

  /** Migrate legacy renderer localStorage aiConfig once if main config has no API key yet */
  async migrateLegacyConfigIfNeeded(legacy: {
    provider?: string
    apiKey?: string
    baseURL?: string
    model?: string
  }): Promise<AgentConfig> {
    const current = this.getConfig()
    const hasAnySavedKey =
      Boolean(current.apiKey?.trim()) ||
      Object.values(current.profiles ?? {}).some((p) => Boolean(p?.apiKey?.trim()))
    if (hasAnySavedKey || !legacy?.apiKey?.trim()) {
      return current
    }
    const provider: AgentProviderId = isValidProvider(legacy.provider)
      ? legacy.provider
      : 'deepseek'
    const preset = AGENT_PROVIDER_PRESETS[provider]
    return this.updateConfig({
      provider,
      apiKey: legacy.apiKey.trim(),
      baseURL: legacy.baseURL?.trim() || preset.defaultBaseURL,
      model: legacy.model?.trim() || preset.defaultModel
    })
  }

  // ==================== Skills (Standard `<skill-id>/SKILL.md` Discovery) ====================

  private resolveBuiltinSkillsDir(): string | null {
    if (this.customBuiltinSkillsDir && fs.existsSync(this.customBuiltinSkillsDir)) {
      return this.customBuiltinSkillsDir
    }
    const candidates: string[] = []
    if (typeof process.resourcesPath === 'string' && process.resourcesPath) {
      candidates.push(path.join(process.resourcesPath, 'app.asar.unpacked', 'resources', 'skills'))
      candidates.push(path.join(process.resourcesPath, 'resources', 'skills'))
    }
    try {
      const appPath = app?.getAppPath?.()
      if (appPath) {
        candidates.push(path.join(appPath, 'resources', 'skills'))
      }
    } catch {}
    candidates.push(path.resolve(__dirname, '../../resources/skills'))
    candidates.push(path.resolve(__dirname, '../../../resources/skills'))
    candidates.push(path.resolve(__dirname, '../../../../resources/skills'))
    candidates.push(path.resolve(process.cwd(), 'resources/skills'))

    for (const dir of candidates) {
      try {
        if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
          return dir
        }
      } catch {}
    }
    return null
  }

  private scanSkillDirectory(dirPath: string, builtin: boolean): Array<AgentSkill & { order?: number }> {
    const discovered: Array<AgentSkill & { order?: number }> = []
    if (!dirPath || !fs.existsSync(dirPath)) return discovered

    try {
      const entries = fs.readdirSync(dirPath, { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        const skillFile = path.join(dirPath, entry.name, 'SKILL.md')
        if (!fs.existsSync(skillFile)) continue
        try {
          const raw = fs.readFileSync(skillFile, 'utf8')
          const stat = fs.statSync(skillFile)
          const parsed = parseSkillMarkdown(raw, {
            fallbackId: entry.name,
            builtin,
            updatedAt: Math.round(stat.mtimeMs)
          })
          discovered.push(parsed)
        } catch (error) {
          console.warn(`[AgentStore] 解析技能文件失败 (${skillFile}):`, error)
        }
      }
    } catch (error) {
      console.warn(`[AgentStore] 扫描技能目录失败 (${dirPath}):`, error)
    }

    return discovered.sort((a, b) => {
      const ordA = typeof a.order === 'number' ? a.order : 999
      const ordB = typeof b.order === 'number' ? b.order : 999
      if (ordA !== ordB) return ordA - ordB
      return (b.updatedAt || 0) - (a.updatedAt || 0)
    })
  }

  private loadBuiltinSkills(): AgentSkill[] {
    const dir = this.resolveBuiltinSkillsDir()
    if (!dir) {
      return []
    }
    const items = this.scanSkillDirectory(dir, true).map(({ order: _ord, ...skill }) => skill)
    return items
  }

  private migrateLegacySkillsJsonOnce(): void {
    if (this.legacySkillsMigrated) return
    this.legacySkillsMigrated = true
    this.ensureDirs()
    try {
      if (!fs.existsSync(this.legacySkillsJsonFile)) return
      const parsed = JSON.parse(fs.readFileSync(this.legacySkillsJsonFile, 'utf8'))
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (!item || typeof item.id !== 'string' || typeof item.name !== 'string') continue
          const safeSlug = this.sanitizeSkillSlug(item.id)
          const skillDir = path.join(this.userSkillsDir, safeSlug)
          const targetFile = path.join(skillDir, 'SKILL.md')
          if (!fs.existsSync(targetFile)) {
            fs.mkdirSync(skillDir, { recursive: true })
            const md = serializeSkillMarkdown({
              id: safeSlug,
              name: String(item.name).slice(0, 80),
              description: String(item.description || '自定义听歌习惯').slice(0, 300),
              icon: String(item.icon || 'sparkles'),
              builtin: false,
              enabled: item.enabled !== false,
              alwaysActive: Boolean(item.alwaysActive),
              triggers: Array.isArray(item.triggers)
                ? item.triggers.map((t: unknown) => String(t).trim()).filter(Boolean)
                : [],
              examples: Array.isArray(item.examples)
                ? item.examples.map((e: unknown) => String(e).trim()).filter(Boolean)
                : [],
              content: String(item.content || '').slice(0, 16000)
            })
            fs.writeFileSync(targetFile, md, 'utf8')
          }
        }
      }
      fs.unlinkSync(this.legacySkillsJsonFile)
    } catch (error) {
      console.warn('[AgentStore] 迁移旧版 skills.json 到 SKILL.md 失败:', error)
    }
  }

  private sanitizeSkillSlug(id: string): string {
    const clean = id
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48)
    return clean || `custom-${randomUUID().slice(0, 8)}`
  }

  private loadCustomSkills(): AgentSkill[] {
    this.migrateLegacySkillsJsonOnce()
    return this.scanSkillDirectory(this.userSkillsDir, false).map(({ order: _ord, ...s }) => s)
  }

  private findCustomSkillDir(skillId: string): string | null {
    this.ensureDirs()
    const direct = path.join(this.userSkillsDir, this.sanitizeSkillSlug(skillId))
    if (fs.existsSync(path.join(direct, 'SKILL.md'))) return direct

    try {
      for (const entry of fs.readdirSync(this.userSkillsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        const file = path.join(this.userSkillsDir, entry.name, 'SKILL.md')
        if (!fs.existsSync(file)) continue
        const parsed = parseSkillMarkdown(fs.readFileSync(file, 'utf8'), {
          fallbackId: entry.name,
          builtin: false
        })
        if (parsed.id === skillId) {
          return path.join(this.userSkillsDir, entry.name)
        }
      }
    } catch {}
    return null
  }

  listSkills(): AgentSkill[] {
    const config = this.getConfig()
    const disabledSet = new Set(config.disabledSkillIds)
    const builtins = this.loadBuiltinSkills().map((skill) => ({
      ...skill,
      source: 'builtin' as const,
      enabled: !disabledSet.has(skill.id)
    }))
    const reservedIds = new Set(builtins.map((b) => b.id))
    const pluginSkills = this.collectExternalSkills()
      .filter((skill) => !reservedIds.has(skill.id))
      .map((skill) => {
        reservedIds.add(skill.id)
        return {
          ...skill,
          builtin: false,
          source: skill.source ?? ('plugin' as const),
          enabled: skill.enabled !== false && !disabledSet.has(skill.id)
        }
      })
    const customs = this.loadCustomSkills()
      .filter((skill) => !reservedIds.has(skill.id))
      .map((skill) => ({
        ...skill,
        source: 'custom' as const,
        enabled: skill.enabled && !disabledSet.has(skill.id)
      }))
    return [...builtins, ...pluginSkills, ...customs]
  }

  async saveCustomSkill(input: AgentSkillInput): Promise<AgentSkill[]> {
    const name = String(input.name || '').trim()
    const content = String(input.content || '').trim()
    if (!name) throw new Error('习惯名称不能为空')
    if (!content) throw new Error('习惯内容不能为空')

    const builtinIds = new Set(this.loadBuiltinSkills().map((b) => b.id))
    if (input.id && builtinIds.has(input.id)) {
      throw new Error('内置核心技能不可覆盖，请新建自定义技能')
    }
    if (
      input.id &&
      (input.id.startsWith('plugin:') ||
        this.collectExternalSkills().some((skill) => skill.id === input.id))
    ) {
      throw new Error('插件提供的技能由对应插件托管，不可直接修改，可通过开关启用或停用')
    }

    const id = input.id ? this.sanitizeSkillSlug(input.id) : `custom-${randomUUID().slice(0, 8)}`
    const existingDir = input.id ? this.findCustomSkillDir(input.id) : null
    const targetDir = existingDir ?? path.join(this.userSkillsDir, id)
    await fsPromises.mkdir(targetDir, { recursive: true })

    const entry: AgentSkill = {
      id,
      name: name.slice(0, 80),
      description: String(input.description || '').trim().slice(0, 300) || '自定义听歌习惯',
      icon: String(input.icon || 'sparkles'),
      builtin: false,
      enabled: input.enabled !== false,
      alwaysActive: Boolean(input.alwaysActive),
      triggers: Array.isArray(input.triggers)
        ? input.triggers.map((t) => String(t).trim()).filter(Boolean)
        : [],
      examples: Array.isArray(input.examples)
        ? input.examples.map((e) => String(e).trim()).filter(Boolean)
        : [],
      content: content.slice(0, 16000),
      updatedAt: Date.now()
    }

    const md = serializeSkillMarkdown(entry)
    await fsPromises.writeFile(path.join(targetDir, 'SKILL.md'), md, 'utf8')

    if (input.enabled !== undefined) {
      await this.toggleSkill(id, input.enabled)
    }

    return this.listSkills()
  }

  async toggleSkill(skillId: string, enabled: boolean): Promise<AgentSkill[]> {
    const config = this.getConfig()
    const set = new Set(config.disabledSkillIds)
    if (enabled) {
      set.delete(skillId)
    } else {
      set.add(skillId)
    }
    await this.updateConfig({ disabledSkillIds: [...set] })

    const customDir = this.findCustomSkillDir(skillId)
    if (customDir) {
      const skillFile = path.join(customDir, 'SKILL.md')
      try {
        const parsed = parseSkillMarkdown(await fsPromises.readFile(skillFile, 'utf8'), {
          fallbackId: path.basename(customDir),
          builtin: false
        })
        if (parsed.enabled !== enabled) {
          parsed.enabled = enabled
          await fsPromises.writeFile(skillFile, serializeSkillMarkdown(parsed), 'utf8')
        }
      } catch {}
    }

    return this.listSkills()
  }

  async deleteCustomSkill(skillId: string): Promise<AgentSkill[]> {
    if (this.loadBuiltinSkills().some((b) => b.id === skillId)) {
      throw new Error('内置核心技能不可删除，可通过开关停用')
    }
    if (
      skillId.startsWith('plugin:') ||
      this.collectExternalSkills().some((skill) => skill.id === skillId)
    ) {
      throw new Error('插件提供的技能随插件生命周期管理，不可直接删除，可通过开关停用')
    }
    const targetDir = this.findCustomSkillDir(skillId)
    if (targetDir) {
      await fsPromises.rm(targetDir, { recursive: true, force: true })
    }

    const config = this.getConfig()
    if (config.disabledSkillIds.includes(skillId)) {
      await this.updateConfig({
        disabledSkillIds: config.disabledSkillIds.filter((id) => id !== skillId)
      })
    }

    return this.listSkills()
  }

  // ==================== Dynamic Welcome Digest Cache ====================

  getWelcomeDigest(): AgentWelcomeDigest | null {
    if (this.welcomeDigestCache) return this.welcomeDigestCache
    this.ensureDirs()
    try {
      if (fs.existsSync(this.welcomeFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.welcomeFile, 'utf8')) as AgentWelcomeDigest
        if (
          parsed &&
          typeof parsed.headline === 'string' &&
          Array.isArray(parsed.items) &&
          parsed.items.length > 0
        ) {
          this.welcomeDigestCache = parsed
          return parsed
        }
      }
    } catch {}
    return null
  }

  async saveWelcomeDigest(digest: AgentWelcomeDigest): Promise<void> {
    this.welcomeDigestCache = digest
    await this.writeJsonAtomic(this.welcomeFile, digest)
  }

  // ==================== Sessions ====================

  private sessionFilePath(sessionId: string): string {
    const safeId = sessionId.replace(/[^a-zA-Z0-9_-]/g, '')
    return path.join(this.sessionsDir, `${safeId}.json`)
  }

  listSessions(): AgentSessionSummary[] {
    if (this.sessionIndexCache) return [...this.sessionIndexCache]
    this.ensureDirs()
    try {
      if (fs.existsSync(this.sessionsIndexFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.sessionsIndexFile, 'utf8'))
        if (Array.isArray(parsed)) {
          this.sessionIndexCache = parsed
            .filter((item) => item && typeof item.id === 'string')
            .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
          return [...this.sessionIndexCache]
        }
      }
    } catch (error) {
      console.warn('[AgentStore] 读取会话索引失败:', error)
    }
    this.sessionIndexCache = []
    return []
  }

  async getSession(sessionId: string): Promise<AgentSession | null> {
    if (!sessionId) return null
    const file = this.sessionFilePath(sessionId)
    try {
      if (!fs.existsSync(file)) return null
      const raw = await fsPromises.readFile(file, 'utf8')
      const parsed = JSON.parse(raw) as AgentSession
      if (!parsed || typeof parsed.id !== 'string' || !Array.isArray(parsed.messages)) {
        return null
      }
      for (const msg of parsed.messages) {
        if (msg.status === 'streaming') {
          msg.status = 'cancelled'
        }
        if (Array.isArray(msg.parts)) {
          for (const part of msg.parts) {
            if (
              part.type === 'tool-call' &&
              (part.status === 'running' ||
                part.status === 'awaiting-approval' ||
                part.status === 'awaiting-input')
            ) {
              part.status = 'denied'
              part.summary = part.summary || '对话已中断'
            }
          }
        }
      }
      return parsed
    } catch (error) {
      console.warn(`[AgentStore] 读取会话 ${sessionId} 失败:`, error)
      return null
    }
  }

  async createSession(initialTitle = '新对话'): Promise<AgentSession> {
    const now = Date.now()
    const session: AgentSession = {
      id: `sess_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
      title: initialTitle,
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
      preview: '',
      messages: []
    }
    await this.saveSession(session)
    return session
  }

  async saveSession(session: AgentSession): Promise<AgentSessionSummary> {
    const trimmedMessages =
      session.messages.length > MAX_MESSAGES_PER_SESSION
        ? session.messages.slice(-MAX_MESSAGES_PER_SESSION)
        : session.messages

    const derivedTitle =
      (!session.title || session.title === '新对话') &&
      trimmedMessages.some((m) => m.role === 'user')
        ? this.deriveTitle(trimmedMessages) || '新对话'
        : session.title || '新对话'

    const preview = this.extractPreview(trimmedMessages)
    const now = Date.now()

    const summary: AgentSessionSummary = {
      id: session.id,
      title: derivedTitle,
      ...(session.aiTitleGenerated ? { aiTitleGenerated: true } : {}),
      createdAt: session.createdAt,
      updatedAt: now,
      messageCount: trimmedMessages.length,
      preview
    }

    const updated: AgentSession = {
      ...summary,
      messages: trimmedMessages
    }

    await this.writeJsonAtomic(this.sessionFilePath(updated.id), updated)

    const list = this.listSessions().filter((s) => s.id !== updated.id)
    list.unshift(summary)

    if (list.length > MAX_SESSIONS) {
      const evicted = list.splice(MAX_SESSIONS)
      for (const old of evicted) {
        await fsPromises.unlink(this.sessionFilePath(old.id)).catch(() => {})
      }
    }

    this.sessionIndexCache = list
    await this.writeJsonAtomic(this.sessionsIndexFile, list)
    return summary
  }

  async deleteSession(sessionId: string): Promise<AgentSessionSummary[]> {
    await fsPromises.unlink(this.sessionFilePath(sessionId)).catch(() => {})
    const list = this.listSessions().filter((s) => s.id !== sessionId)
    this.sessionIndexCache = list
    await this.writeJsonAtomic(this.sessionsIndexFile, list)
    return [...list]
  }

  async clearAllSessions(): Promise<void> {
    const list = this.listSessions()
    for (const item of list) {
      await fsPromises.unlink(this.sessionFilePath(item.id)).catch(() => {})
    }
    this.sessionIndexCache = []
    await this.writeJsonAtomic(this.sessionsIndexFile, [])
  }

  /**
   * Atomically updates a session's AI-generated title and/or latest assistant message follow-up chips
   * without clobbering concurrent message mutations.
   */
  async enrichSessionAfterTurn(params: {
    sessionId: string
    messageId: string
    aiTitle?: string
    markTitleGenerated?: boolean
    followUps?: AgentFollowUpSuggestion[]
  }): Promise<AgentSessionSummary | null> {
    const latest = await this.getSession(params.sessionId)
    if (!latest) return null

    if (params.aiTitle && params.aiTitle.trim()) {
      latest.title = params.aiTitle.trim().slice(0, 28)
      if (params.markTitleGenerated !== false) {
        latest.aiTitleGenerated = true
      }
    }

    if (params.followUps?.length) {
      const msg = latest.messages.find((m) => m.id === params.messageId)
      if (msg) {
        msg.followUps = params.followUps
      }
    }

    return this.saveSession(latest)
  }

  private deriveTitle(messages: AgentMessage[]): string {
    const firstUser = messages.find((m) => m.role === 'user')
    if (!firstUser) return ''
    const textPart = firstUser.parts.find((p) => p.type === 'text')
    if (!textPart || textPart.type !== 'text') return ''
    const cleaned = textPart.text.replace(/\s+/g, ' ').trim()
    return cleaned.length > 24 ? `${cleaned.slice(0, 24)}…` : cleaned
  }

  private extractPreview(messages: AgentMessage[]): string {
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i]
      for (let j = msg.parts.length - 1; j >= 0; j--) {
        const part = msg.parts[j]
        if (part.type === 'text' && part.text.trim()) {
          return part.text.replace(/\s+/g, ' ').trim().slice(0, 80)
        }
        if (part.type === 'tool-call' && part.summary) {
          return `[${part.title}] ${part.summary}`.slice(0, 80)
        }
      }
    }
    return ''
  }
}

export const agentStore = new AgentStore()
