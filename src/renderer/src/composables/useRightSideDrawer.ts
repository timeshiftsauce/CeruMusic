import { computed, onBeforeUnmount, watch, type Ref } from 'vue'
import { useListenTogetherStore } from '@renderer/store/ListenTogether'

export type RightSideDrawerId = 'playlist' | 'notifications' | 'agent'

interface DrawerRegistration {
  isOpen: () => boolean
  close: () => void
}

const registry = new Map<RightSideDrawerId, DrawerRegistration>()

/**
 * Close all registered right-side drawers except `exceptId`.
 */
export function closeOtherRightSideDrawers(exceptId?: RightSideDrawerId): void {
  for (const [id, entry] of registry.entries()) {
    if (id !== exceptId && entry.isOpen()) {
      entry.close()
    }
  }
}

/**
 * Unified coordinator for CeruMusic's right-side floating panels
 * (PlaylistDrawer, NotificationCenter, AgentCopilotDrawer):
 * 1. Ensures at most ONE right-side panel is open at any moment.
 * 2. Exposes reactive `isFullPlayImmersive` so drawers automatically switch to
 *    smoked dark frosted glass whenever the full-screen player (`FullPlay`) is open.
 */
export function useRightSideDrawer(
  id: RightSideDrawerId,
  openRef: Ref<boolean>,
  closeFn?: () => void
) {
  const ltStore = useListenTogetherStore()
  const close = closeFn ?? (() => {
    openRef.value = false
  })

  registry.set(id, {
    isOpen: () => Boolean(openRef.value),
    close
  })

  const stopWatch = watch(
    openRef,
    (isOpen) => {
      if (isOpen) {
        closeOtherRightSideDrawers(id)
      }
    },
    { flush: 'sync' }
  )

  onBeforeUnmount(() => {
    stopWatch()
    const current = registry.get(id)
    if (current?.close === close) {
      registry.delete(id)
    }
  })

  const isFullPlayImmersive = computed(() => Boolean(ltStore.fullPlayVisible))

  return {
    isFullPlayImmersive,
    closeOthers: () => closeOtherRightSideDrawers(id)
  }
}
