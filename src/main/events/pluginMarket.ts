import { randomUUID } from 'node:crypto'
import { ipcMain, net } from 'electron'
import { PERMISSION_GROUPS, permissionGroup } from '@shiqianjiang/ceru-plugin-sdk'
import {
  canInstallFromMarket,
  compareMarketVersions,
  marketAction,
  type MarketEntry,
  type MarketInstall,
  type MarketPreferences,
  type MarketQuickUpdateResult,
  type MarketReview,
  type MarketState
} from '@common/pluginMarket'
import {
  evaluatePluginCompatibility,
  requirementsFromEngines,
  type PluginRequirements
} from '@common/pluginCompatibility'
import type { PluginDescriptor } from '@common/pluginDescriptor'
import pluginService from '../services/plugin'
import { configManager } from '../services/ConfigManager'
import { PluginMarket } from '../services/plugin/market'
import { MAX_PLUGIN_FILE_BYTES } from '../services/plugin/externalInstall'
import { getHostEnvironment } from '../services/plugin/hostEnvironment'
import { describeInstalled, readInstalledArtifact } from '../services/plugin/runtimes'
import { canonical } from '../services/plugin/shared/permissions'
import { readTrustedConsent, trustedPublisher } from '../services/plugin/trusted/consent'
import { assertMainWindowRequest } from '../services/plugin/uiBridge'

interface MarketDraft {
  entry: MarketEntry
  code: string
  previous: string | null
  createdAt: number
}

const DRAFT_TTL_MS = 15 * 60_000
const MAX_DRAFTS = 24

function mergeRequirements(
  entryRequires: PluginRequirements | undefined,
  descriptor: PluginDescriptor
): PluginRequirements | undefined {
  const fromEngines = requirementsFromEngines(descriptor.engines)
  if (!entryRequires && !fromEngines) return undefined
  return {
    ...(entryRequires?.appVersion || fromEngines?.appVersion
      ? { appVersion: fromEngines?.appVersion ?? entryRequires?.appVersion }
      : {}),
    ...(entryRequires?.hostApi || fromEngines?.hostApi
      ? { hostApi: fromEngines?.hostApi ?? entryRequires?.hostApi }
      : {}),
    ...(entryRequires?.logicRuntime || fromEngines?.logicRuntime
      ? { logicRuntime: fromEngines?.logicRuntime ?? entryRequires?.logicRuntime }
      : {})
  }
}

function buildMarketReview(
  entry: MarketEntry,
  parsed: ReturnType<typeof readInstalledArtifact>,
  descriptor: PluginDescriptor,
  current: PluginDescriptor | undefined
): MarketReview {
  const host = getHostEnvironment()
  const requires = mergeRequirements(entry.requires, descriptor)
  const compatibility = evaluatePluginCompatibility(requires, entry.apiVersion, host)
  return {
    signature: parsed.artifact.signatureStatus,
    permissions: descriptor.permissions.map((p) => {
      const group = permissionGroup(p.name)
      const old = current?.permissions.find(
        (other) => other.key === p.key && other.name === p.name
      )
      return {
        key: p.key,
        name: p.name,
        title: group ? PERMISSION_GROUPS[group].title : p.name,
        reason: p.reason,
        optional: !!p.optional,
        scope: p.scope,
        change: !current
          ? undefined
          : !old
            ? '新增'
            : canonical(old.scope ?? {}) !== canonical(p.scope ?? {})
              ? '范围变更'
              : undefined
      }
    }),
    componentViews: descriptor.views.some((v) => v.kind === 'component'),
    requires,
    compatibility
  }
}

export function registerPluginMarket() {
  const market = new PluginMarket(
    (url, options) => net.fetch(String(url), options),
    configManager.get('pluginMarketPreferences'),
    configManager.get('pluginMarketCatalog'),
    (catalog) => configManager.set('pluginMarketCatalog', catalog)
  )
  const withHost = (state: MarketState): MarketState => ({
    ...state,
    host: getHostEnvironment()
  })

  ipcMain.handle('plugin:market-state', async (event, refresh = false) => {
    assertMainWindowRequest(event, '只有主界面可以浏览插件市场')
    const state = refresh ? await market.refresh() : market.state()
    return withHost(state)
  })
  ipcMain.handle('plugin:market-preferences', (event, value: MarketPreferences) => {
    assertMainWindowRequest(event, '只有主界面可以设置市场节点')
    const state = market.configure(value)
    configManager.set('pluginMarketPreferences', state.preferences)
    return withHost(state)
  })

  ipcMain.handle(
    'plugin:market-readme',
    (event, input: Pick<MarketInstall, 'id' | 'apiVersion' | 'sha256'>) => {
      assertMainWindowRequest(event, '只有主界面可以读取插件说明')
      return market.readme(market.find(input.id, input.apiVersion, input.sha256))
    }
  )

  const drafts = new Map<string, MarketDraft>()
  const activePreviews = new Set<string>()
  const pruneDrafts = () => {
    const now = Date.now()
    for (const [k, item] of drafts) {
      if (now - item.createdAt > DRAFT_TTL_MS) drafts.delete(k)
    }
    while (drafts.size >= MAX_DRAFTS) {
      const oldest = drafts.keys().next().value
      if (!oldest) break
      drafts.delete(oldest)
    }
  }

  ipcMain.handle(
    'plugin:market-preview',
    async (event, key: string, input: MarketInstall): Promise<MarketReview> => {
      assertMainWindowRequest(event, '只有主界面可以预览安装权限')
      if (typeof key !== 'string' || !/^[a-f0-9-]{36}$/i.test(key)) throw Error('无效的安装请求')
      pruneDrafts()
      activePreviews.add(key)
      try {
        const entry = market.find(input.id, input.apiVersion, input.sha256)
        const code = await market.download(entry, MAX_PLUGIN_FILE_BYTES)
        const parsed = readInstalledArtifact(code)
        const descriptor = describeInstalled(entry.id, parsed)
        if (
          descriptor.id !== entry.id ||
          descriptor.version !== entry.version ||
          descriptor.runtime !== entry.apiVersion
        )
          throw Error('插件文件与目录信息不符，请刷新市场')
        const current = (await pluginService.getPluginsList()).find(
          (p) => p.descriptor?.id === entry.id && !p.shadowBy
        )?.descriptor
        const previous = current ? current.runtime + '/' + current.version : null
        if (previous !== input.previous) throw Error('本机插件版本已变化，请关闭并重新选择')
        if (!activePreviews.has(key)) throw Error('预览已关闭')
        const review = buildMarketReview(entry, parsed, descriptor, current)
        drafts.set(key, { entry, code, previous, createdAt: Date.now() })
        return review
      } finally {
        activePreviews.delete(key)
      }
    }
  )

  ipcMain.handle('plugin:market-dismiss', (event, key: string) => {
    assertMainWindowRequest(event, '只有主界面可以关闭安装预览')
    activePreviews.delete(key)
    drafts.delete(key)
  })

  const commitMarketDraft = async (draft: MarketDraft) => {
    const { entry, code, previous } = draft
    const host = getHostEnvironment()
    const entryCompat = evaluatePluginCompatibility(entry.requires, entry.apiVersion, host)
    if (!entryCompat.compatible) {
      throw Error('当前澜音环境不满足安装要求：' + entryCompat.reasons.join('；'))
    }
    await pluginService.addPlugin(code, entry.id + '.js', undefined, (current) => {
      market.find(entry.id, entry.apiVersion, entry.sha256)
      if (
        (current ? current.runtime + '/' + current.version : null) !== previous ||
        !canInstallFromMarket(marketAction(entry, current, host))
      )
        throw Error('本机插件已变化，请重新确认版本')
    })
  }

  ipcMain.handle('plugin:market-install', async (event, key: string) => {
    assertMainWindowRequest(event, '只有主界面可以安装市场插件')
    pruneDrafts()
    const draft = drafts.get(key)
    if (!draft) throw Error('请重新查看插件权限后安装')
    drafts.delete(key)
    await commitMarketDraft(draft)
  })

  ipcMain.handle(
    'plugin:market-quick-update',
    async (event, input: MarketInstall): Promise<MarketQuickUpdateResult> => {
      assertMainWindowRequest(event, '只有主界面可以快捷更新市场插件')
      const entry = market.find(input.id, input.apiVersion, input.sha256)
      const host = getHostEnvironment()
      const precheck = evaluatePluginCompatibility(entry.requires, entry.apiVersion, host)
      if (!precheck.compatible) {
        throw Error('当前澜音环境不满足更新要求：' + precheck.reasons.join('；'))
      }
      const installedItem = (await pluginService.getPluginsList()).find(
        (p) => p.descriptor?.id === entry.id && !p.shadowBy
      )
      const current = installedItem?.descriptor
      if (!installedItem || !current) {
        throw Error('未找到已安装的旧版插件，请从插件市场安装')
      }
      if (installedItem.development) {
        throw Error('该插件当前处于开发者预览模式，请先移除开发文件')
      }
      const previous = current.runtime + '/' + current.version
      if (previous !== input.previous) {
        throw Error('本机插件版本已变化，请刷新后重试')
      }
      if (
        current.runtime === entry.apiVersion &&
        compareMarketVersions(entry.version, current.version) <= 0
      ) {
        throw Error('当前已是最新或更高版本')
      }

      const code = await market.download(entry, MAX_PLUGIN_FILE_BYTES)
      const parsed = readInstalledArtifact(code)
      const descriptor = describeInstalled(entry.id, parsed)
      if (
        descriptor.id !== entry.id ||
        descriptor.version !== entry.version ||
        descriptor.runtime !== entry.apiVersion
      ) {
        throw Error('插件文件与目录信息不符，请刷新市场')
      }

      const review = buildMarketReview(entry, parsed, descriptor, current)
      if (review.compatibility && !review.compatibility.compatible) {
        throw Error('当前澜音环境不满足更新要求：' + review.compatibility.reasons.join('；'))
      }

      const hasPermissionEscalation = review.permissions.some((p) => Boolean(p.change))
      const isCrossGeneration = current.runtime !== entry.apiVersion
      const needsTrustedConsent =
        Boolean(descriptor.trusted) &&
        !readTrustedConsent(
          installedItem.pluginId,
          parsed.header.manifest as any,
          trustedPublisher(parsed.artifact as any)
        )

      const draft: MarketDraft = { entry, code, previous, createdAt: Date.now() }
      if (hasPermissionEscalation || isCrossGeneration || needsTrustedConsent) {
        pruneDrafts()
        const key = randomUUID()
        drafts.set(key, draft)
        return { status: 'needs-review', key, entry, review }
      }

      await commitMarketDraft(draft)
      return {
        status: 'updated',
        id: entry.id,
        version: entry.version,
        previousVersion: current.version
      }
    }
  )
}
