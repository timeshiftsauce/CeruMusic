import { describe, expect, test } from '@jest/globals'
import {
  clearXiaojiangUpgradeBadge,
  closeXiaojiangUpgradeGuide,
  isXiaojiangUpgradeBadgeActive,
  markXiaojiangUpgradeModalSeen,
  openXiaojiangUpgradeGuide,
  shouldAutoShowXiaojiangUpgrade,
  XIAOJIANG_BADGE_CLEARED_KEY,
  XIAOJIANG_MODAL_SEEN_KEY,
  XIAOJIANG_UPGRADE_MILESTONE,
  xiaojiangUpgradeDialogOpen
} from './xiaojiangOnboarding'

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial))
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    }
  }
}

describe('xiaojiangOnboarding (post-update guide & unread topbar badge)', () => {
  test('triggers once on upgrade, preserves topbar dot on "Later", and clears dot when Xiaojiang is opened', async () => {
    const store = createMemoryStorage()

    // Fresh upgrade (or older milestone stored)
    expect(shouldAutoShowXiaojiangUpgrade(store)).toBe(true)
    expect(isXiaojiangUpgradeBadgeActive(store)).toBe(true)

    // Older milestone still triggers new milestone onboarding
    const legacyStore = createMemoryStorage({
      [XIAOJIANG_MODAL_SEEN_KEY]: 'legacy-ai-v0'
    })
    expect(shouldAutoShowXiaojiangUpgrade(legacyStore)).toBe(true)

    // User clicks "稍后再看" -> modal never nags again on restart, topbar badge stays active
    markXiaojiangUpgradeModalSeen(store)
    expect(shouldAutoShowXiaojiangUpgrade(store)).toBe(false)
    expect(isXiaojiangUpgradeBadgeActive(store)).toBe(true)

    // User opens Xiaojiang drawer or clicks a feature card -> badge clears permanently for this milestone
    clearXiaojiangUpgradeBadge(store)
    expect(isXiaojiangUpgradeBadgeActive(store)).toBe(false)
    expect(store.getItem(XIAOJIANG_BADGE_CLEARED_KEY)).toBe(XIAOJIANG_UPGRADE_MILESTONE)

    // openXiaojiangUpgradeGuide promise resolves only after closeXiaojiangUpgradeGuide (FIFO queue contract)
    let resolved = false
    const pending = openXiaojiangUpgradeGuide().then(() => {
      resolved = true
    })
    expect(xiaojiangUpgradeDialogOpen.value).toBe(true)
    expect(resolved).toBe(false)

    closeXiaojiangUpgradeGuide(true)
    await pending
    expect(xiaojiangUpgradeDialogOpen.value).toBe(false)
    expect(resolved).toBe(true)
  })
})
