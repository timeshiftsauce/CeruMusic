import { CERU_API_RESOURCE } from '@common/api/resources'
import {
  formatFishAmount,
  type AgentUsageMeta,
  type FishBootstrapPayload,
  type FishLedgerFilter,
  type FishLedgerItem,
  type FishLedgerPage,
  type FishManagedModel,
  type FishTopupPackage,
  type FishWalletInfo
} from '@common/fish/types'
import { Request } from '@renderer/utils/request'

/**
 * UI 先行期 Mock 开关：
 * 生产后端部署 `/api/ai/*` 后，或本地启动联调时传入 `VITE_USE_MOCK_FISH=false` 即切至真实后端。
 */
export const USE_MOCK_FISH = import.meta.env.VITE_USE_MOCK_FISH !== 'false'

/** 真实后端 API 根地址（默认沿用 CERU_API_RESOURCE；本地联调可用 VITE_CERU_API_BASE_URL 覆盖） */
export const FISH_API_BASE_URL =
  (import.meta.env.VITE_CERU_API_BASE_URL as string | undefined)?.trim() || CERU_API_RESOURCE

/** 仅 Mock 沙盒模式下开放「模拟充值到账」按钮，便于端到端体验庆祝动效与扣费 */
export const ALLOW_MOCK_SANDBOX_TOPUP = USE_MOCK_FISH

let _ceruFishRequest: Request | null = null
function getCeruFishRequest(): Request {
  if (!_ceruFishRequest) {
    _ceruFishRequest = new Request(CERU_API_RESOURCE)
  }
  return _ceruFishRequest
}

const MOCK_MODELS: FishManagedModel[] = [
  {
    modelKey: 'ceru-deepseek-v4',
    displayName: 'DeepSeek V4 (极速)',
    description: '高性价比日常对话与歌单工具调用，响应飞快。',
    tags: ['推荐', '极速', '工具'],
    inputMilliPer1M: 2000,
    outputMilliPer1M: 6000,
    estimatedPerTurnLabel: '约 0.006 小鱼干/轮',
    reasoningProfile: {
      supported: true,
      canDisable: true,
      efforts: ['low', 'high', 'max']
    },
    enabled: true,
    isDefault: true,
    maintenanceMessage: null
  },
  {
    modelKey: 'ceru-claude-sonnet',
    displayName: 'Claude Sonnet 5.5',
    description: '擅长细腻乐评写作与复杂多步 Agent 编排。',
    tags: ['推理', '文笔'],
    inputMilliPer1M: 8000,
    outputMilliPer1M: 24000,
    estimatedPerTurnLabel: '约 0.024 小鱼干/轮',
    reasoningProfile: {
      supported: true,
      canDisable: false,
      efforts: ['low', 'medium', 'high', 'max']
    },
    enabled: true,
    isDefault: false,
    maintenanceMessage: null
  },
  {
    modelKey: 'ceru-gemini-pro',
    displayName: 'Gemini 4 Neon',
    description: '超长上下文歌曲与插件文档分析，均衡全能。',
    tags: ['长上下文', '工具'],
    inputMilliPer1M: 5000,
    outputMilliPer1M: 15000,
    estimatedPerTurnLabel: '约 0.015 小鱼干/轮',
    reasoningProfile: {
      supported: true,
      canDisable: true,
      efforts: ['low', 'medium', 'high']
    },
    enabled: true,
    isDefault: false,
    maintenanceMessage: null
  }
]

const MOCK_PACKAGES: FishTopupPackage[] = [
  {
    id: 'pkg_starter_10',
    title: '轻享补充包',
    fishAmountMilli: 10_000,
    priceCents: 500,
    badge: null,
    sortOrder: 1,
    enabled: true
  },
  {
    id: 'pkg_popular_50',
    title: '日常畅聊包',
    fishAmountMilli: 50_000,
    priceCents: 2000,
    badge: '最划算',
    sortOrder: 2,
    enabled: true
  },
  {
    id: 'pkg_pro_150',
    title: '深度创作包',
    fishAmountMilli: 150_000,
    priceCents: 5000,
    badge: '高额优惠',
    sortOrder: 3,
    enabled: true
  }
]

interface MockAccountBucket {
  wallet: FishWalletInfo
  ledgers: FishLedgerItem[]
}

const mockBuckets = new Map<string, MockAccountBucket>()
let mockSeq = 1

function getOrCreateMockBucket(userId: string): MockAccountBucket {
  let bucket = mockBuckets.get(userId)
  if (!bucket) {
    // 严格零赠送策略：新账号余额严格为 0 毫鱼干
    bucket = {
      wallet: {
        userId,
        balanceMilli: 0,
        totalRechargedMilli: 0,
        totalAdminAddedMilli: 0,
        totalConsumedMilli: 0,
        status: 'active',
        freezeReason: null,
        lastConsumeAt: null,
        updatedAt: new Date().toISOString()
      },
      ledgers: []
    }
    mockBuckets.set(userId, bucket)
  }
  return bucket
}

function unwrapPayload<T>(raw: any): T {
  if (raw && typeof raw === 'object' && ('data' in raw) && ('code' in raw || 'success' in raw)) {
    return raw.data as T
  }
  return raw as T
}

export async function acquireCeruAccessToken(): Promise<string> {
  if (USE_MOCK_FISH) return 'mock_token'
  return getCeruFishRequest().acquireAccessToken()
}

export async function fetchFishBootstrap(params: {
  signedIn: boolean
  userId?: string
}): Promise<FishBootstrapPayload> {
  if (USE_MOCK_FISH) {
    await new Promise((r) => setTimeout(r, 90))
    const bucket = params.signedIn && params.userId ? getOrCreateMockBucket(params.userId) : null
    return {
      serviceEnabled: true,
      minRequestMilli: 10,
      managedSearchEnabled: true,
      searchCostMilli: 20,
      fetchCostMilli: 20,
      fishPerYuanMilli: 2500,
      wallet: bucket ? { ...bucket.wallet } : null,
      models: MOCK_MODELS.map((m) => ({ ...m })),
      packages: MOCK_PACKAGES.map((p) => ({ ...p }))
    }
  }
  const baseOverride = FISH_API_BASE_URL !== CERU_API_RESOURCE ? { baseURL: FISH_API_BASE_URL } : undefined
  const raw = await getCeruFishRequest().getPublic('/ai/bootstrap', baseOverride)
  return unwrapPayload<FishBootstrapPayload>(raw)
}

export async function fetchFishLedger(params: {
  userId: string
  filter: FishLedgerFilter
  page?: number
  pageSize?: number
}): Promise<FishLedgerPage> {
  const page = Math.max(1, params.page ?? 1)
  const pageSize = Math.max(1, Math.min(100, params.pageSize ?? 20))
  if (USE_MOCK_FISH) {
    await new Promise((r) => setTimeout(r, 60))
    const bucket = getOrCreateMockBucket(params.userId)
    const filtered = bucket.ledgers.filter((item) => {
      if (params.filter === 'in') return item.deltaMilli > 0
      if (params.filter === 'out') return item.deltaMilli < 0
      return true
    })
    const start = (page - 1) * pageSize
    return {
      items: filtered.slice(start, start + pageSize).map((item) => ({ ...item })),
      total: filtered.length,
      page,
      pageSize
    }
  }
  const raw = await getCeruFishRequest().get('/ai/wallet/ledger', {
    ...(FISH_API_BASE_URL !== CERU_API_RESOURCE ? { baseURL: FISH_API_BASE_URL } : {}),
    params: { filter: params.filter, page, pageSize }
  })
  return unwrapPayload<FishLedgerPage>(raw)
}

export async function simulateMockTopup(params: {
  userId: string
  pkg: FishTopupPackage
}): Promise<FishWalletInfo> {
  await new Promise((r) => setTimeout(r, 220))
  const bucket = getOrCreateMockBucket(params.userId)
  const nextBalance = bucket.wallet.balanceMilli + params.pkg.fishAmountMilli
  const now = new Date().toISOString()
  bucket.wallet = {
    ...bucket.wallet,
    balanceMilli: nextBalance,
    totalRechargedMilli: bucket.wallet.totalRechargedMilli + params.pkg.fishAmountMilli,
    updatedAt: now
  }
  bucket.ledgers.unshift({
    id: `ldg_mock_${Date.now()}_${mockSeq++}`,
    userId: params.userId,
    type: 'topup',
    deltaMilli: params.pkg.fishAmountMilli,
    balanceAfterMilli: nextBalance,
    remark: `Mock 沙盒充值 · ${params.pkg.title} (+${formatFishAmount(params.pkg.fishAmountMilli, 0)})`,
    createdAt: now
  })
  return { ...bucket.wallet }
}

export function recordMockUsageSettlement(params: {
  userId: string
  usage: AgentUsageMeta
}): number | null {
  if (!USE_MOCK_FISH) return params.usage.balanceAfterMilli ?? null
  const bucket = getOrCreateMockBucket(params.userId)
  const actualCost = Math.min(bucket.wallet.balanceMilli, Math.max(0, params.usage.costMilli))
  const nextBalance = bucket.wallet.balanceMilli - actualCost
  const now = new Date().toISOString()
  bucket.wallet = {
    ...bucket.wallet,
    balanceMilli: nextBalance,
    totalConsumedMilli: bucket.wallet.totalConsumedMilli + actualCost,
    lastConsumeAt: now,
    updatedAt: now
  }
  bucket.ledgers.unshift({
    id: `ldg_mock_use_${Date.now()}_${mockSeq++}`,
    userId: params.userId,
    type: 'ai_consume',
    deltaMilli: -actualCost,
    balanceAfterMilli: nextBalance,
    modelKey: params.usage.modelKey,
    modelName: params.usage.modelName,
    inputTokens: params.usage.inputTokens,
    outputTokens: params.usage.outputTokens,
    cacheHitTokens: params.usage.cacheHitTokens,
    cacheWriteTokens: params.usage.cacheWriteTokens,
    reasoningTokens: params.usage.reasoningTokens,
    remark: `小酱对话 · ${params.usage.modelName}`,
    createdAt: now
  })
  return nextBalance
}
