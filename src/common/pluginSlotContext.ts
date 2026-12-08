import type { JsonObject } from '@shiqianjiang/ceru-plugin-sdk'
import type { PluginDescriptor } from './pluginDescriptor'

export type SlotPlacement = 'bar' | 'personalization'
export type SlotMountContext = { placement?: SlotPlacement }

const SLOT_PLACEMENTS: Record<string, ReadonlySet<string>> = {
  'player.actions': new Set<SlotPlacement>(['bar', 'personalization'])
}

export function slotMountProps(
  descriptor: PluginDescriptor,
  surfaceId: string,
  slot: string,
  context?: SlotMountContext
): JsonObject {
  if (
    descriptor.runtime !== 3 ||
    !descriptor.slots.some((item) => item.slot === slot && item.view === surfaceId)
  ) {
    throw Error('插件槽位未启用')
  }
  if (context === undefined) return {}
  if (!context || typeof context !== 'object' || Array.isArray(context)) {
    throw Error('插件槽位上下文无效')
  }
  const keys = Object.keys(context)
  if (keys.some((key) => key !== 'placement')) {
    throw Error('插件槽位上下文包含未知字段')
  }
  if (context.placement === undefined) return {}
  const allowed = SLOT_PLACEMENTS[slot]
  if (typeof context.placement !== 'string' || !allowed?.has(context.placement)) {
    throw Error('插件槽位挂载位置无效')
  }
  return { placement: context.placement }
}
