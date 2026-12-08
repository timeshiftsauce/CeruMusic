import { computed, ref } from 'vue'
import type { Router } from 'vue-router'
import { MessagePlugin } from '@renderer/plugin/notifications'
import { desktopBridge } from '@renderer/services/desktopBridge'
import { pluginInstallErrorMessage } from '@renderer/services/pluginInstallError'
import { refreshPluginContributions } from '@renderer/services/pluginState'
import {
  compareMarketVersions,
  type MarketEntry,
  type MarketInstalled,
  type MarketReview,
  type MarketState
} from '@common/pluginMarket'
import {
  HOST_API_VERSION,
  HOST_LOGIC_RUNTIME,
  evaluatePluginCompatibility,
  type HostEnvironment,
  type PluginCompatibilityResult
} from '@common/pluginCompatibility'

const DISMISSED_STORAGE_KEY = 'ceru:plugin-market-dismissed-updates:v1'

export interface UpdatablePluginItem {
  id: string
  current: MarketInstalled
  entry: MarketEntry
}

export interface PendingMarketReviewItem {
  key: string
  entry: MarketEntry
  review: MarketReview
  previous: string
}

const DEFAULT_HOST: HostEnvironment = {
  appVersion: '2.7.0',
  hostApi: HOST_API_VERSION,
  logicRuntime: HOST_LOGIC_RUNTIME
}

export const marketCatalogState = ref<MarketState | null>(null)
export const installedMarketMap = ref<Record<string, MarketInstalled>>({})
export const marketInventoryReady = ref(false)
export const marketSyncing = ref(false)
export const updatingPluginIds = ref<Set<string>>(new Set())
export const batchUpdatingPlugins = ref(false)
export const pendingQuickReviews = ref<PendingMarketReviewItem[]>([])

export const activeQuickReview = computed<PendingMarketReviewItem | null>(
  () => pendingQuickReviews.value[0] ?? null
)

export const hostEnvironment = computed<HostEnvironment>(
  () => marketCatalogState.value?.host ?? DEFAULT_HOST
)

function readDismissedSet(): Set<string> {
  try {
    const raw = localStorage.getItem(DISMISSED_STORAGE_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed)
      ? new Set(parsed.filter((item): item is string => typeof item === 'string'))
      : new Set()
  } catch {
    return new Set()
  }
}

function writeDismissedSet(values: Set<string>): void {
  try {
    const trimmed = [...values].slice(-200)
    localStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(trimmed))
  } catch {
    // Ignore storage quota issues
  }
}

export function dismissPluginUpdateNotice(items: UpdatablePluginItem[]): void {
  const set = readDismissedSet()
  for (const item of items) {
    set.add(`${item.id}@${item.entry.version}`)
  }
  writeDismissedSet(set)
}

export const updatablePlugins = computed<UpdatablePluginItem[]>(() => {
  const state = marketCatalogState.value
  if (!state || !marketInventoryReady.value) return []
  const host = hostEnvironment.value
  const map = installedMarketMap.value
  const list: UpdatablePluginItem[] = []

  for (const entry of state.entries) {
    const current = map[entry.id]
    if (!current || current.development) continue
    if (current.runtime !== entry.apiVersion) continue
    if (compareMarketVersions(entry.version, current.version) <= 0) continue
    const compat = evaluatePluginCompatibility(entry.requires, entry.apiVersion, host)
    if (!compat.compatible) continue
    list.push({ id: entry.id, current, entry })
  }
  return list
})

export const updatableById = computed<Record<string, MarketEntry>>(() =>
  Object.fromEntries(updatablePlugins.value.map((item) => [item.id, item.entry]))
)

export const incompatibleUpdatesById = computed<
  Record<string, { entry: MarketEntry; compatibility: PluginCompatibilityResult }>
>(() => {
  const state = marketCatalogState.value
  if (!state || !marketInventoryReady.value) return {}
  const host = hostEnvironment.value
  const map = installedMarketMap.value
  const out: Record<string, { entry: MarketEntry; compatibility: PluginCompatibilityResult }> = {}

  for (const entry of state.entries) {
    const current = map[entry.id]
    if (!current || current.development) continue
    if (current.runtime !== entry.apiVersion) continue
    if (compareMarketVersions(entry.version, current.version) <= 0) continue
    const compatibility = evaluatePluginCompatibility(entry.requires, entry.apiVersion, host)
    if (!compatibility.compatible) {
      out[entry.id] = { entry, compatibility }
    }
  }
  return out
})

export const updatablePluginCount = computed(() => updatablePlugins.value.length)

let inventorySeq = 0
export async function syncInstalledMarketInventory(): Promise<Record<string, MarketInstalled>> {
  const req = ++inventorySeq
  const rows = await desktopBridge.api.plugins.loadAllPlugins()
  if (req !== inventorySeq) return installedMarketMap.value
  if (!Array.isArray(rows)) {
    throw new Error(rows?.error || '读取本机插件失败')
  }
  const next = Object.fromEntries(
    rows
      .filter((row) => row.pluginInfo?.id && !row.shadowBy)
      .map((row) => [
        row.pluginInfo.id as string,
        {
          version: String(row.pluginInfo.version),
          runtime: row.runtime,
          development: Boolean(row.development)
        } satisfies MarketInstalled
      ])
  )
  installedMarketMap.value = next
  marketInventoryReady.value = true
  return next
}

let catalogSeq = 0
export async function syncMarketCatalog(refresh = false): Promise<MarketState> {
  const req = ++catalogSeq
  if (refresh) marketSyncing.value = true
  try {
    if (!marketCatalogState.value) {
      const cached = await desktopBridge.api.plugins.marketState(false)
      if (req === catalogSeq) marketCatalogState.value = cached
    }
    if (refresh || !marketCatalogState.value) {
      const fresh = await desktopBridge.api.plugins.marketState(refresh)
      if (req === catalogSeq) marketCatalogState.value = fresh
    }
    return marketCatalogState.value!
  } finally {
    if (refresh && req === catalogSeq) marketSyncing.value = false
  }
}

function setPluginUpdating(id: string, busy: boolean) {
  const next = new Set(updatingPluginIds.value)
  if (busy) next.add(id)
  else next.delete(id)
  updatingPluginIds.value = next
}

export async function quickUpdatePlugin(
  entry: MarketEntry,
  options: { silentSuccess?: boolean } = {}
): Promise<'updated' | 'needs-review' | 'failed'> {
  if (updatingPluginIds.value.has(entry.id)) return 'failed'
  const current = installedMarketMap.value[entry.id]
  if (!current) {
    MessagePlugin.warning('未找到已安装的旧版插件，请刷新列表')
    return 'failed'
  }
  const previous = `${current.runtime}/${current.version}`
  setPluginUpdating(entry.id, true)
  try {
    const result = await desktopBridge.api.plugins.marketQuickUpdate({
      id: entry.id,
      apiVersion: entry.apiVersion,
      sha256: entry.sha256,
      previous
    })
    if (result.status === 'needs-review') {
      pendingQuickReviews.value = [
        ...pendingQuickReviews.value.filter((item) => item.entry.id !== entry.id),
        { key: result.key, entry: result.entry, review: result.review, previous }
      ]
      return 'needs-review'
    }
    if (!options.silentSuccess) {
      MessagePlugin.success(`${entry.name} 已更新至 v${result.version}`)
    }
    await Promise.all([
      syncInstalledMarketInventory().catch(console.warn),
      refreshPluginContributions(true).catch(console.warn)
    ])
    return 'updated'
  } catch (error) {
    MessagePlugin.error(`${entry.name} 更新失败：${pluginInstallErrorMessage(error)}`)
    await syncInstalledMarketInventory().catch(console.warn)
    return 'failed'
  } finally {
    setPluginUpdating(entry.id, false)
  }
}

export async function quickUpdateAllPlugins(): Promise<void> {
  if (batchUpdatingPlugins.value) return
  const targets = [...updatablePlugins.value]
  if (!targets.length) return
  batchUpdatingPlugins.value = true
  let updatedCount = 0
  let reviewCount = 0
  try {
    for (const item of targets) {
      const outcome = await quickUpdatePlugin(item.entry, { silentSuccess: true })
      if (outcome === 'updated') updatedCount++
      else if (outcome === 'needs-review') reviewCount++
    }
    if (updatedCount > 0 && reviewCount === 0) {
      MessagePlugin.success(`已完成 ${updatedCount} 个插件的一键更新`)
    } else if (updatedCount > 0 && reviewCount > 0) {
      MessagePlugin.info(
        `已自动更新 ${updatedCount} 个插件，另有 ${reviewCount} 个插件包含权限变更需确认`
      )
    }
  } finally {
    batchUpdatingPlugins.value = false
  }
}

export async function confirmActiveQuickReview(): Promise<void> {
  const current = activeQuickReview.value
  if (!current) return
  setPluginUpdating(current.entry.id, true)
  try {
    await desktopBridge.api.plugins.marketInstall(current.key)
    pendingQuickReviews.value = pendingQuickReviews.value.filter((item) => item.key !== current.key)
    MessagePlugin.success(`${current.entry.name} 已更新至 v${current.entry.version}`)
    await Promise.all([
      syncInstalledMarketInventory().catch(console.warn),
      refreshPluginContributions(true).catch(console.warn)
    ])
  } catch (error) {
    MessagePlugin.error(pluginInstallErrorMessage(error))
    pendingQuickReviews.value = pendingQuickReviews.value.filter((item) => item.key !== current.key)
    await syncInstalledMarketInventory().catch(console.warn)
  } finally {
    setPluginUpdating(current.entry.id, false)
  }
}

export function dismissActiveQuickReview(): void {
  const current = activeQuickReview.value
  if (!current) return
  pendingQuickReviews.value = pendingQuickReviews.value.filter((item) => item.key !== current.key)
  void desktopBridge.api.plugins.marketDismiss(current.key).catch(console.warn)
}

let watcherStarted = false
let watcherCleanup: (() => void) | undefined

export function startPluginMarketUpdateWatcher(router: Router): () => void {
  if (watcherStarted && watcherCleanup) return watcherCleanup
  watcherStarted = true

  const stopChanged = desktopBridge.api.plugins.onChanged((change) => {
    if (change?.type !== 'views-updated') {
      void syncInstalledMarketInventory().catch(() => {})
    }
  })

  const timer = setTimeout(async () => {
    try {
      await Promise.all([syncInstalledMarketInventory(), syncMarketCatalog(true)])
      const updates = updatablePlugins.value
      if (!updates.length) return

      const currentRoute = router.currentRoute.value
      if (currentRoute.path === '/settings' && currentRoute.query.category === 'plugins') {
        return
      }

      const dismissed = readDismissedSet()
      const fresh = updates.filter((item) => !dismissed.has(`${item.id}@${item.entry.version}`))
      if (!fresh.length) return

      const names = fresh
        .slice(0, 2)
        .map((item) => `${item.entry.name} v${item.entry.version}`)
        .join('、')
      const titleText =
        fresh.length > 1 ? `发现 ${fresh.length} 个插件有新版本` : '发现插件新版本'
      const descText = fresh.length > 2 ? `${names} 等可更新` : names

      let handle: Promise<any> | any
      const closeToast = () => {
        if (!handle) return
        Promise.resolve(handle)
          .then((inst) => inst?.close?.())
          .catch(() => {})
      }

      handle = MessagePlugin.info({
        content: titleText,
        description: descText,
        duration: 10000,
        closeBtn: true,
        action: {
          label: '前往更新',
          onClick: () => {
            closeToast()
            void router.push({
              path: '/settings',
              query: { category: 'plugins', tab: 'installed' }
            })
          }
        },
        cancel: {
          label: '忽略此版',
          onClick: () => {
            dismissPluginUpdateNotice(fresh)
            closeToast()
          }
        }
      })
    } catch {
      // Background check stays completely silent when offline or unreachable
    }
  }, 4200)

  watcherCleanup = () => {
    clearTimeout(timer)
    stopChanged()
    watcherStarted = false
    watcherCleanup = undefined
  }
  return watcherCleanup
}
