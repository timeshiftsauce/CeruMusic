import type { AgentReasoningProfile } from '@common/agent/types'

/** 1 小鱼干 = 1,000 毫鱼干，严格使用整数毫鱼干避免浮点精度误差。 */
export const MILLI_PER_FISH = 1000

export type FishWalletStatus = 'active' | 'frozen'
export type FishLedgerType = 'topup' | 'admin_adjust' | 'ai_consume' | 'refund'
export type FishLedgerFilter = 'all' | 'in' | 'out'
export type AgentRouteMode = 'managed_proxy' | 'custom_byok'

export interface FishWalletInfo {
  userId: string
  username?: string | null
  displayName?: string | null
  avatar?: string | null
  balanceMilli: number
  totalRechargedMilli: number
  totalAdminAddedMilli: number
  totalConsumedMilli: number
  status: FishWalletStatus
  freezeReason?: string | null
  lastConsumeAt?: string | null
  updatedAt: string
}

export interface FishManagedModel {
  modelKey: string
  displayName: string
  description: string
  tags: string[]
  inputMilliPer1M: number
  outputMilliPer1M: number
  estimatedPerTurnLabel: string
  reasoningProfile: AgentReasoningProfile
  enabled: boolean
  isDefault: boolean
  maintenanceMessage?: string | null
}

export interface FishTopupPackage {
  id: string
  title: string
  fishAmountMilli: number
  priceCents: number
  badge?: string | null
  sortOrder: number
  enabled: boolean
}

export interface FishLedgerItem {
  id: string
  userId?: string
  type: FishLedgerType
  deltaMilli: number
  balanceAfterMilli: number
  requestId?: string | null
  modelKey?: string | null
  modelName?: string | null
  inputTokens?: number | null
  outputTokens?: number | null
  reasoningTokens?: number | null
  remark: string
  operatorId?: string | null
  createdAt: string
}

export interface FishBootstrapPayload {
  serviceEnabled: boolean
  minRequestMilli: number
  wallet: FishWalletInfo | null
  models: FishManagedModel[]
  packages: FishTopupPackage[]
}

export interface FishLedgerPage {
  items: FishLedgerItem[]
  total: number
  page: number
  pageSize: number
}

export interface AgentUsageMeta {
  modelKey: string
  modelName: string
  inputTokens: number
  outputTokens: number
  reasoningTokens: number
  costMilli: number
  balanceAfterMilli?: number
}

export interface FishRechargeCelebrationEvent {
  addedMilli: number
  newBalanceMilli: number
  packageTitle?: string
  isMockSandbox: boolean
}

/** 整数毫鱼干确定性格式化，绝不使用浮点除法产生 `.000000001`。 */
export function formatFishAmount(milli: number, decimals = 2): string {
  const safe = Number.isFinite(milli) ? Math.trunc(milli) : 0
  const negative = safe < 0
  const abs = Math.abs(safe)
  const intPart = Math.floor(abs / MILLI_PER_FISH)
  const fracMilli = abs % MILLI_PER_FISH
  if (decimals <= 0) {
    return `${negative ? '-' : ''}${intPart}`
  }
  const fullFrac = String(fracMilli).padStart(3, '0')
  const clampedDecimals = Math.min(3, Math.max(1, decimals))
  return `${negative ? '-' : ''}${intPart}.${fullFrac.slice(0, clampedDecimals)}`
}

export function formatYuanPrice(priceCents: number): string {
  const safe = Math.max(0, Math.trunc(priceCents || 0))
  const yuan = Math.floor(safe / 100)
  const cents = safe % 100
  if (cents === 0) return String(yuan)
  return `${yuan}.${String(cents).padStart(2, '0')}`
}

export function coinStackCountForMilli(fishAmountMilli: number): 1 | 2 | 3 {
  const fish = fishAmountMilli / MILLI_PER_FISH
  if (fish >= 100) return 3
  if (fish >= 30) return 2
  return 1
}
