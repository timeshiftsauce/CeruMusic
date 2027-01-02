import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { AgentConfig } from '@common/agent/types'
import {
  formatFishAmount,
  type AgentUsageMeta,
  type FishLedgerFilter,
  type FishLedgerItem,
  type FishManagedModel,
  type FishRechargeCelebrationEvent,
  type FishTopupPackage,
  type FishWalletInfo
} from '@common/fish/types'
import {
  USE_MOCK_FISH,
  fetchFishBootstrap,
  fetchFishLedger,
  recordMockUsageSettlement,
  simulateMockTopup
} from '@renderer/api/fishWallet'
import { useAuthStore } from '@renderer/store/Auth'

export interface GateRejection {
  code: string
  message: string
}

export const useFishWalletStore = defineStore('ceru-fish-wallet', () => {
  const authStore = useAuthStore()

  const loading = ref(false)
  const loadingLedger = ref(false)
  const topupBusy = ref(false)
  const serviceEnabled = ref(true)
  const minRequestMilli = ref(10)
  const managedSearchEnabled = ref(false)
  const searchCostMilli = ref(20)
  const fetchCostMilli = ref(20)
  const fishPerYuanMilli = ref(2500)
  const error = ref<string | null>(null)

  const wallet = ref<FishWalletInfo | null>(null)
  const models = ref<FishManagedModel[]>([])
  const packages = ref<FishTopupPackage[]>([])
  const ledgers = ref<FishLedgerItem[]>([])
  const ledgerFilter = ref<FishLedgerFilter>('all')
  const ledgerPage = ref(1)
  const ledgerTotal = ref(0)
  const hasMoreLedger = computed(() => ledgers.value.length < ledgerTotal.value)

  const walletModalOpen = ref(false)
  const celebrationQueue = ref<FishRechargeCelebrationEvent[]>([])
  const celebrationEvent = computed<FishRechargeCelebrationEvent | null>(
    () => celebrationQueue.value[0] ?? null
  )

  let refreshEpoch = 0
  let activeRefreshAuthKey = ''
  let observedUserId = ''
  let observedBalanceMilli: number | null = null
  let observedTotalCreditedMilli: number | null = null
  let initialized = false

  const signedIn = computed(() =>
    Boolean(authStore.isAuthenticated && authStore.user?.sub?.trim())
  )
  const currentUserId = computed(() => (signedIn.value ? String(authStore.user!.sub).trim() : ''))

  const balanceMilli = computed(() => (signedIn.value ? (wallet.value?.balanceMilli ?? 0) : 0))
  const isFrozen = computed(() => signedIn.value && wallet.value?.status === 'frozen')
  const hasSufficientBalance = computed(
    () =>
      signedIn.value &&
      !isFrozen.value &&
      balanceMilli.value > 0 &&
      balanceMilli.value >= minRequestMilli.value
  )
  const activeModels = computed(() => models.value.filter((m) => m.enabled))

  function findModel(modelKey?: string): FishManagedModel | null {
    if (!modelKey) return null
    return models.value.find((m) => m.modelKey === modelKey) ?? null
  }

  /** 双门禁预检：返回 null 表示放行，否则返回结构化拦截原因 */
  function preflightManagedTurn(config: AgentConfig): GateRejection | null {
    if (config.enabled === false) {
      return { code: 'AI_SERVICE_PAUSED', message: '小酱助手当前已在设置中暂停' }
    }
    if (!signedIn.value) {
      return { code: 'UNAUTHENTICATED', message: '使用澜音官方 AI 需先登录澜音账号' }
    }
    if (!serviceEnabled.value) {
      return {
        code: 'AI_SERVICE_PAUSED',
        message: '澜音官方 AI 服务暂未开放，可先切换自带 Key'
      }
    }
    if (isFrozen.value) {
      return {
        code: 'WALLET_FROZEN',
        message: wallet.value?.freezeReason || '你的小鱼干钱包已被冻结，暂无法发起请求'
      }
    }
    if (balanceMilli.value <= 0 || balanceMilli.value < minRequestMilli.value) {
      return {
        code: 'INSUFFICIENT_FISH',
        message: `当前小鱼干余额为 ${formatFishAmount(balanceMilli.value)}，充值后即可使用澜音官方对话`
      }
    }
    const target = findModel(config.managedModelKey)
    if (models.value.length > 0 && !target) {
      return {
        code: 'MODEL_DISABLED',
        message: '当前所选模型已下架或不存在，请切换其他可用模型'
      }
    }
    if (target && !target.enabled) {
      return {
        code: 'MODEL_DISABLED',
        message: target.maintenanceMessage || '所选模型正在维护中，请切换其他可用模型'
      }
    }
    return null
  }

  async function refresh(force = false): Promise<void> {
    if (loading.value && !force) return
    const epoch = ++refreshEpoch
    const expectedSignedIn = signedIn.value
    const expectedUser = currentUserId.value
    const expectedFilter = ledgerFilter.value
    activeRefreshAuthKey = `${expectedSignedIn ? 1 : 0}:${expectedUser}`
    const prevUser = observedUserId
    const prevBalance = observedBalanceMilli
    const prevCredited = observedTotalCreditedMilli

    loading.value = true
    error.value = null
    try {
      const data = await fetchFishBootstrap({
        signedIn: expectedSignedIn,
        userId: expectedSignedIn ? expectedUser : undefined
      })
      if (
        epoch !== refreshEpoch ||
        signedIn.value !== expectedSignedIn ||
        currentUserId.value !== expectedUser
      ) {
        return
      }
      serviceEnabled.value = data.serviceEnabled
      minRequestMilli.value = data.minRequestMilli
      managedSearchEnabled.value = Boolean(data.managedSearchEnabled)
      searchCostMilli.value = data.searchCostMilli ?? 20
      fetchCostMilli.value = data.fetchCostMilli ?? 20
      fishPerYuanMilli.value = data.fishPerYuanMilli ?? 2500
      wallet.value = data.wallet
      models.value = data.models
      packages.value = data.packages

      if (expectedSignedIn && expectedUser) {
        const ldg = await fetchFishLedger({
          userId: expectedUser,
          filter: expectedFilter,
          page: 1,
          pageSize: 20
        })
        if (
          epoch !== refreshEpoch ||
          !signedIn.value ||
          currentUserId.value !== expectedUser ||
          ledgerFilter.value !== expectedFilter
        ) {
          return
        }
        ledgers.value = ldg.items
        ledgerPage.value = 1
        ledgerTotal.value = ldg.total

        if (data.wallet) {
          const nextBalance = data.wallet.balanceMilli
          const nextCredited =
            (data.wallet.totalRechargedMilli ?? 0) + (data.wallet.totalAdminAddedMilli ?? 0)
          const sameUser = prevUser === expectedUser
          const creditDelta =
            sameUser && prevCredited !== null ? nextCredited - prevCredited : 0
          const balanceDelta =
            sameUser && prevBalance !== null ? nextBalance - prevBalance : 0
          const addedMilli =
            creditDelta > 0 ? creditDelta : balanceDelta > 0 ? balanceDelta : 0

          observedUserId = expectedUser
          observedBalanceMilli = nextBalance
          observedTotalCreditedMilli = nextCredited

          if (addedMilli > 0) {
            const positiveRow = ldg.items.find((it) => it.deltaMilli > 0 && it.remark?.trim())
            celebrationQueue.value.push({
              addedMilli,
              newBalanceMilli: nextBalance,
              packageTitle: positiveRow?.remark?.trim(),
              isMockSandbox: false
            })
          }
        }
      } else {
        ledgers.value = []
        ledgerTotal.value = 0
        observedUserId = ''
        observedBalanceMilli = null
        observedTotalCreditedMilli = null
      }
    } catch (err) {
      if (epoch === refreshEpoch) {
        error.value = err instanceof Error ? err.message : String(err)
      }
    } finally {
      if (epoch === refreshEpoch) {
        loading.value = false
        activeRefreshAuthKey = ''
      }
    }
  }

  async function setLedgerFilter(filter: FishLedgerFilter): Promise<void> {
    if (ledgerFilter.value === filter) return
    ledgerFilter.value = filter
    if (!signedIn.value || !currentUserId.value) return
    const expectedUser = currentUserId.value
    loadingLedger.value = true
    try {
      const res = await fetchFishLedger({
        userId: expectedUser,
        filter,
        page: 1,
        pageSize: 20
      })
      if (!signedIn.value || currentUserId.value !== expectedUser || ledgerFilter.value !== filter) {
        return
      }
      ledgers.value = res.items
      ledgerPage.value = 1
      ledgerTotal.value = res.total
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      loadingLedger.value = false
    }
  }

  async function loadMoreLedger(): Promise<void> {
    if (!signedIn.value || !currentUserId.value || loadingLedger.value || !hasMoreLedger.value) {
      return
    }
    const expectedUser = currentUserId.value
    const expectedFilter = ledgerFilter.value
    const nextPage = ledgerPage.value + 1
    loadingLedger.value = true
    try {
      const res = await fetchFishLedger({
        userId: expectedUser,
        filter: expectedFilter,
        page: nextPage,
        pageSize: 20
      })
      if (
        !signedIn.value ||
        currentUserId.value !== expectedUser ||
        ledgerFilter.value !== expectedFilter
      ) {
        return
      }
      ledgers.value = [...ledgers.value, ...res.items]
      ledgerPage.value = nextPage
      ledgerTotal.value = res.total
    } finally {
      loadingLedger.value = false
    }
  }

  async function simulateSandboxTopup(pkg: FishTopupPackage): Promise<boolean> {
    if (!signedIn.value || !currentUserId.value || topupBusy.value) return false
    const expectedUser = currentUserId.value
    const expectedFilter = ledgerFilter.value
    refreshEpoch++
    topupBusy.value = true
    error.value = null
    try {
      const nextWallet = await simulateMockTopup({ userId: expectedUser, pkg })
      wallet.value = nextWallet
      observedUserId = expectedUser
      observedBalanceMilli = nextWallet.balanceMilli
      observedTotalCreditedMilli =
        (nextWallet.totalRechargedMilli ?? 0) + (nextWallet.totalAdminAddedMilli ?? 0)
      celebrationQueue.value.push({
        addedMilli: pkg.fishAmountMilli,
        newBalanceMilli: nextWallet.balanceMilli,
        packageTitle: pkg.title,
        isMockSandbox: true
      })
      const ldg = await fetchFishLedger({
        userId: expectedUser,
        filter: expectedFilter,
        page: 1,
        pageSize: 20
      })
      if (signedIn.value && currentUserId.value === expectedUser && ledgerFilter.value === expectedFilter) {
        ledgers.value = ldg.items
        ledgerPage.value = 1
        ledgerTotal.value = ldg.total
      }
      return true
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
      return false
    } finally {
      topupBusy.value = false
    }
  }

  function applyUsageSettlement(meta: AgentUsageMeta): void {
    const uid = currentUserId.value
    if (!uid) return
    if (USE_MOCK_FISH) {
      const nextBal = recordMockUsageSettlement({ userId: uid, usage: meta })
      if (wallet.value && nextBal !== null) {
        wallet.value = {
          ...wallet.value,
          balanceMilli: nextBal,
          totalConsumedMilli: wallet.value.totalConsumedMilli + Math.min(wallet.value.balanceMilli, meta.costMilli),
          updatedAt: new Date().toISOString()
        }
        if (observedBalanceMilli === null || nextBal < observedBalanceMilli) {
          observedBalanceMilli = nextBal
        }
      }
      void fetchFishLedger({ userId: uid, filter: ledgerFilter.value, page: 1, pageSize: 20 }).then(
        (res) => {
          if (currentUserId.value === uid) {
            ledgers.value = res.items
            ledgerTotal.value = res.total
          }
        }
      )
      return
    }

    if (wallet.value && typeof meta.balanceAfterMilli === 'number') {
      wallet.value = {
        ...wallet.value,
        balanceMilli: meta.balanceAfterMilli,
        totalConsumedMilli: wallet.value.totalConsumedMilli + meta.costMilli,
        updatedAt: new Date().toISOString()
      }
      if (observedBalanceMilli === null || meta.balanceAfterMilli < observedBalanceMilli) {
        observedBalanceMilli = meta.balanceAfterMilli
      }
    }
    if (meta.costMilli > 0 && (ledgerFilter.value === 'all' || ledgerFilter.value === 'out')) {
      ledgers.value = [
        {
          id: `ldg_pending_${Date.now()}`,
          type: 'ai_consume',
          deltaMilli: -meta.costMilli,
          balanceAfterMilli: meta.balanceAfterMilli ?? balanceMilli.value,
          modelKey: meta.modelKey,
          modelName: meta.modelName,
          inputTokens: meta.inputTokens,
          outputTokens: meta.outputTokens,
          cacheHitTokens: meta.cacheHitTokens,
          cacheWriteTokens: meta.cacheWriteTokens,
          reasoningTokens: meta.reasoningTokens,
          remark: `小酱对话 · ${meta.modelName}`,
          createdAt: new Date().toISOString()
        },
        ...ledgers.value
      ]
      ledgerTotal.value += 1
    }
    void fetchFishLedger({ userId: uid, filter: ledgerFilter.value, page: 1, pageSize: 20 })
      .then((res) => {
        if (currentUserId.value === uid) {
          ledgers.value = res.items
          ledgerTotal.value = res.total
        }
      })
      .catch(() => {})
  }

  function openWalletModal(): void {
    walletModalOpen.value = true
    void refresh(signedIn.value)
  }

  function closeWalletModal(): void {
    walletModalOpen.value = false
  }

  function triggerRechargeCelebration(ev: FishRechargeCelebrationEvent): void {
    if (ev.addedMilli <= 0) return
    celebrationQueue.value.push({ ...ev })
    if (signedIn.value) {
      observedUserId = currentUserId.value
      observedBalanceMilli = ev.newBalanceMilli
      if (observedTotalCreditedMilli !== null) {
        observedTotalCreditedMilli += ev.addedMilli
      }
    }
  }

  function dismissCelebration(): void {
    if (celebrationQueue.value.length > 0) {
      celebrationQueue.value = celebrationQueue.value.slice(1)
    }
  }

  function ensureInitialized(): void {
    if (initialized) return
    initialized = true
    void refresh()
  }

  watch(
    () => `${signedIn.value ? 1 : 0}:${currentUserId.value}`,
    (nextKey) => {
      if (!signedIn.value) {
        wallet.value = null
        ledgers.value = []
        ledgerTotal.value = 0
        celebrationQueue.value = []
        observedUserId = ''
        observedBalanceMilli = null
        observedTotalCreditedMilli = null
      }
      if (loading.value && activeRefreshAuthKey === nextKey) return
      void refresh(true)
    }
  )

  return {
    loading,
    loadingLedger,
    topupBusy,
    serviceEnabled,
    minRequestMilli,
    managedSearchEnabled,
    searchCostMilli,
    fetchCostMilli,
    fishPerYuanMilli,
    error,
    wallet,
    models,
    activeModels,
    packages,
    ledgers,
    ledgerFilter,
    hasMoreLedger,
    walletModalOpen,
    celebrationEvent,
    signedIn,
    currentUserId,
    balanceMilli,
    isFrozen,
    hasSufficientBalance,
    findModel,
    preflightManagedTurn,
    refresh,
    setLedgerFilter,
    loadMoreLedger,
    simulateSandboxTopup,
    applyUsageSettlement,
    openWalletModal,
    closeWalletModal,
    triggerRechargeCelebration,
    dismissCelebration,
    ensureInitialized
  }
})
