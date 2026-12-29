import { desktopBridge } from '@renderer/services/desktopBridge'
import { isPublicTrackRef } from '@common/musicItem'
import { computed, shallowRef } from 'vue'
import type { AccountSummary,ResourceRef } from '@shiqianjiang/ceru-plugin-sdk'
import { MessagePlugin } from '@renderer/plugin/notifications'
import { activePluginContributions } from './pluginState'

export const pluginAccountItems = computed(() =>
  activePluginContributions.value.flatMap(({ pluginId, descriptor }) =>
    (descriptor.accounts ?? []).map((item) => ({
      ...item,
      ...item.legacy,
      runtime:descriptor.runtime,
      ownerId:descriptor.id,
      pluginId,
      key: `plugin-account:${pluginId}:${item.id}`
    }))
  )
)
export const pluginAccountSummaries = shallowRef<Record<string, AccountSummary>>({})
export const pluginConnections = shallowRef<Record<string,{active:string|null;rows:{id:string;expired?:boolean;syncLikes?:boolean;summary:AccountSummary}[]}>>({})
export const accountLikesRevision=shallowRef(0)
export function isActivePluginAccountConnection(
  pluginId: string,
  providerId: string,
  connectionId: string
): boolean {
  if (!pluginId || !providerId || !connectionId) return false
  return pluginAccountItems.value.some(
    (item) =>
      item.runtime === 3 &&
      item.ownerId === pluginId &&
      item.providers?.includes(providerId) &&
      pluginConnections.value[item.key]?.active === connectionId
  )
}
export async function syncPlatformLike(song:{pluginResource?:ResourceRef;source?:string;songmid?:string|number}|unknown,liked:boolean){
  const item = (song && typeof song === 'object' ? song : {}) as {
    pluginResource?: ResourceRef
    source?: string
    songmid?: string | number
  }
  const ref = item.pluginResource
  if (ref && ref.kind !== 'track') return
  const publicTrack = !ref || isPublicTrackRef(ref)
  const providerId = String(ref?.providerId ?? item.source ?? '').trim()
  const trackId = String(ref?.id ?? item.songmid ?? '').trim()
  if (!providerId || providerId === 'local' || providerId === 'private' || !trackId) return
  const targets = pluginAccountItems.value.filter(
    (account) =>
      account.runtime === 3 &&
      account.capabilities?.includes('likes') &&
      account.providers?.includes(providerId) &&
      (publicTrack || account.ownerId === ref?.pluginId)
  )
  for (const target of targets) {
    const state = pluginConnections.value[target.key]
    const row = state?.rows.find(
      (entry) => entry.id === state.active && entry.syncLikes && !entry.expired
    )
    if (!row || (!publicTrack && ref?.connectionId !== undefined && ref.connectionId !== row.id))
      continue
    try {
      await desktopBridge.api.plugins.accountLikes(target.pluginId, target.id, row.id, liked, {
        kind: 'track',
        pluginId: target.ownerId,
        providerId,
        id: trackId,
        connectionId: row.id
      })
      accountLikesRevision.value++
    } catch {
      MessagePlugin.warning('本地收藏已更新，平台同步未确认成功')
    }
  }
}
const revisions = new Map<string, number>()

/** Only public, plugin-declared summaries reach the account menu. */
export async function refreshPluginAccounts(pluginId?: string,validate=false) {
  const items = pluginAccountItems.value
  const keys = new Set(items.map((item) => item.key))
  pluginAccountSummaries.value = Object.fromEntries(
    Object.entries(pluginAccountSummaries.value).filter(([key]) => keys.has(key))
  )
  pluginConnections.value = Object.fromEntries(Object.entries(pluginConnections.value).filter(([key])=>keys.has(key)))
  await Promise.all(
    items
      .filter((item) => !pluginId || item.pluginId === pluginId)
      .map(async (item) => {
        const revision = (revisions.get(item.key) ?? 0) + 1
        revisions.set(item.key, revision)
        try {
          const connections = item.runtime === 3 ? await desktopBridge.api.plugins.accountConnections(item.pluginId,item.id,validate) : undefined
          const summary = connections ? connections.rows.find(row=>row.id===connections.active)?.summary ?? {signedIn:false,displayName:'未登录'} : await desktopBridge.api.plugins.accountSummary(item.pluginId, item.id)
          if (
            revisions.get(item.key) !== revision ||
            !pluginAccountItems.value.some((current) => current.key === item.key)
          )
            return
          if (connections) pluginConnections.value = {...pluginConnections.value,[item.key]:connections}
          pluginAccountSummaries.value = { ...pluginAccountSummaries.value, [item.key]: summary }
        } catch {
          if (revisions.get(item.key) !== revision) return
          const next = { ...pluginAccountSummaries.value }
          delete next[item.key]
          const remaining={...pluginConnections.value};delete remaining[item.key];pluginConnections.value=remaining
          pluginAccountSummaries.value = next
        }
      })
  )
}
