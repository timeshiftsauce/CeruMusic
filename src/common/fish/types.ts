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
  cacheHitMilliPer1M?: number | null
  cacheWriteMilliPer1M?: number | null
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
  cacheHitTokens?: number | null
  cacheWriteTokens?: number | null
  remark: string
  operatorId?: string | null
  createdAt: string
}

export interface FishBootstrapPayload {
  serviceEnabled: boolean
  minRequestMilli: number
  fishPerYuanMilli?: number
  managedSearchEnabled?: boolean
  searchCostMilli?: number
  fetchCostMilli?: number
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
  cacheHitTokens?: number
  cacheWriteTokens?: number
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

/** 规范化历史/新账单备注，去除生硬技术词。 */
export function formatLedgerRemark(raw: string, fallbackModelName?: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^小酱对话代理扣费\s*[·•]\s*/, '小酱对话 · ')
    .replace(/官方小鱼干托管/g, '澜音官方')
    .replace(/托管代理/g, '澜音官方')
  if (cleaned) return cleaned
  if (fallbackModelName && fallbackModelName.trim()) {
    return `小酱对话 · ${fallbackModelName.trim()}`
  }
  return ''
}

export function formatCompactTokenCount(n: number): string {
  const safe = Math.max(0, Math.round(n || 0))
  if (safe >= 1000) {
    const k = (safe / 1000).toFixed(1)
    return `${k.endsWith('.0') ? k.slice(0, -2) : k}k`
  }
  return String(safe)
}

export function formatLedgerTokenMeta(item: {
  inputTokens?: number | null
  outputTokens?: number | null
  cacheHitTokens?: number | null
}): string {
  if (item.inputTokens == null || item.outputTokens == null) return ''
  if (item.inputTokens === 0 && item.outputTokens === 0) return ''
  const inLabel = formatCompactTokenCount(item.inputTokens)
  const outLabel = formatCompactTokenCount(item.outputTokens)
  const hit = Math.max(0, item.cacheHitTokens ?? 0)
  if (hit > 0 && item.inputTokens > 0) {
    const pct = Math.min(100, Math.round((hit / item.inputTokens) * 100))
    return `输入 ${inLabel}（缓存 ${pct}%）· 输出 ${outLabel}`
  }
  return `输入 ${inLabel} · 输出 ${outLabel}`
}
