import { computed, ref } from 'vue'

export const XIAOJIANG_UPGRADE_MILESTONE = 'xiaojiang-2026-v2'
export const XIAOJIANG_MODAL_SEEN_KEY = 'ceru.xiaojiang.onboarding.modalSeen'
export const XIAOJIANG_BADGE_CLEARED_KEY = 'ceru.xiaojiang.onboarding.badgeCleared'

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function getSafeStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null
  } catch {
    return null
  }
}

const modalSeenMilestone = ref<string>(getSafeStorage()?.getItem(XIAOJIANG_MODAL_SEEN_KEY) ?? '')
const badgeClearedMilestone = ref<string>(
  getSafeStorage()?.getItem(XIAOJIANG_BADGE_CLEARED_KEY) ?? ''
)

export const xiaojiangUpgradeDialogOpen = ref(false)
let pendingDialogResolvers: Array<() => void> = []

export function shouldAutoShowXiaojiangUpgrade(
  storage: Pick<StorageLike, 'getItem'> | null = getSafeStorage()
): boolean {
  if (!storage) return false
  return storage.getItem(XIAOJIANG_MODAL_SEEN_KEY) !== XIAOJIANG_UPGRADE_MILESTONE
}

export function isXiaojiangUpgradeBadgeActive(
  storage: Pick<StorageLike, 'getItem'> | null = getSafeStorage()
): boolean {
  if (!storage) return false
  return storage.getItem(XIAOJIANG_BADGE_CLEARED_KEY) !== XIAOJIANG_UPGRADE_MILESTONE
}

/**
 * Reactive flag for the top-bar Xiaojiang icon unread upgrade indicator.
 * Remains true if the user clicked "稍后再看" until they open Xiaojiang at least once.
 */
export const hasXiaojiangUpgradeBadge = computed(
  () => badgeClearedMilestone.value !== XIAOJIANG_UPGRADE_MILESTONE
)

export function markXiaojiangUpgradeModalSeen(
  storage: StorageLike | null = getSafeStorage()
): void {
  modalSeenMilestone.value = XIAOJIANG_UPGRADE_MILESTONE
  try {
    storage?.setItem(XIAOJIANG_MODAL_SEEN_KEY, XIAOJIANG_UPGRADE_MILESTONE)
  } catch {
    // Ignore storage quota errors
  }
}

export function clearXiaojiangUpgradeBadge(
  storage: StorageLike | null = getSafeStorage()
): void {
  markXiaojiangUpgradeModalSeen(storage)
  badgeClearedMilestone.value = XIAOJIANG_UPGRADE_MILESTONE
  try {
    storage?.setItem(XIAOJIANG_BADGE_CLEARED_KEY, XIAOJIANG_UPGRADE_MILESTONE)
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Opens the Xiaojiang upgrade tour modal and resolves once the user closes or acts on it,
 * matching `appEntryQueue`'s FIFO completion contract.
 */
export function openXiaojiangUpgradeGuide(): Promise<void> {
  xiaojiangUpgradeDialogOpen.value = true
  return new Promise<void>((resolve) => {
    pendingDialogResolvers.push(resolve)
  })
}

export function closeXiaojiangUpgradeGuide(clearBadge = false): void {
  if (clearBadge) {
    clearXiaojiangUpgradeBadge()
  } else {
    markXiaojiangUpgradeModalSeen()
  }
  xiaojiangUpgradeDialogOpen.value = false
  const resolvers = pendingDialogResolvers.splice(0)
  for (const resolve of resolvers) {
    resolve()
  }
}
