<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { gsap } from 'gsap'
import { RefreshCw, X } from 'lucide-vue-next'
import {
  coinStackCountForMilli,
  formatFishAmount,
  formatLedgerRemark,
  formatLedgerTokenMeta,
  formatYuanPrice,
  type FishLedgerFilter,
  type FishLedgerItem,
  type FishTopupPackage
} from '@common/fish/types'
import { ALLOW_MOCK_SANDBOX_TOPUP, USE_MOCK_FISH } from '@renderer/api/fishWallet'
import { useAuthStore } from '@renderer/store/Auth'
import { useFishWalletStore } from '@renderer/store/FishWallet'
import { MessagePlugin } from '@renderer/plugin/notifications'
import ShButton from '@renderer/components/AI/ui/ShButton.vue'
import ShSegmented from '@renderer/components/AI/ui/ShSegmented.vue'
import '@renderer/components/AI/ui/shadcn.scss'
import FishIcon from './FishIcon.vue'
import StackedFishCoins from './StackedFishCoins.vue'

const fishWallet = useFishWalletStore()
const authStore = useAuthStore()

const selectedPkg = ref<FishTopupPackage | null>(null)
const hoveredPkgId = ref<string | null>(null)
const displayBalanceMilli = ref(0)
let balanceTween: gsap.core.Tween | null = null

const filterOptions = [
  { value: 'all', label: '全部' },
  { value: 'in', label: '充值入账' },
  { value: 'out', label: '消费记录' }
]

const statusBadge = computed(() => {
  if (fishWallet.isFrozen) return { text: '账户已冻结', cls: 'danger' }
  if (fishWallet.hasSufficientBalance) return { text: '余额充足', cls: 'ok' }
  return { text: '余额不足', cls: 'warn' }
})

watch(
  () => fishWallet.balanceMilli,
  (next) => {
    balanceTween?.kill()
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduced || !fishWallet.walletModalOpen) {
      displayBalanceMilli.value = next
      return
    }
    const obj = { val: displayBalanceMilli.value }
    balanceTween = gsap.to(obj, {
      val: next,
      duration: 0.48,
      ease: 'power3.out',
      onUpdate: () => {
        displayBalanceMilli.value = Math.round(obj.val)
      }
    })
  },
  { immediate: true }
)

watch(
  () => fishWallet.walletModalOpen,
  (open) => {
    if (!open) {
      selectedPkg.value = null
    } else {
      displayBalanceMilli.value = fishWallet.balanceMilli
    }
  }
)

function formatLedgerTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}/${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}`
}

function ledgerSignLabel(item: FishLedgerItem): string {
  const pos = item.deltaMilli >= 0
  return `${pos ? '+' : ''}${formatFishAmount(item.deltaMilli, 3)}`
}

async function handleMockRecharge(pkg: FishTopupPackage): Promise<void> {
  const ok = await fishWallet.simulateSandboxTopup(pkg)
  if (ok) {
    selectedPkg.value = null
  } else {
    MessagePlugin.error(fishWallet.error || '模拟入账失败')
  }
}

function handlePayClick(): void {
  MessagePlugin.info('在线支付通道即将上线，敬请期待')
}

function handleLogin(): void {
  fishWallet.closeWalletModal()
  void authStore.login()
}
</script>

<template>
  <Teleport to="body">
    <Transition name="fw-modal">
      <div
        v-if="fishWallet.walletModalOpen"
        class="fw-overlay"
        role="dialog"
        aria-modal="true"
        aria-label="小鱼干钱包"
        @click.self="fishWallet.closeWalletModal()"
      >
        <section class="fw-dialog">
          <header class="fw-header">
            <div class="fw-title-wrap">
              <FishIcon :size="24" variant="coin-face" />
              <h3>小鱼干钱包</h3>
              <span v-if="USE_MOCK_FISH" class="fw-env-tag">Mock 沙盒预览</span>
            </div>
            <div class="fw-header-actions">
              <ShButton
                variant="ghost"
                size="icon-sm"
                title="刷新账本"
                :disabled="fishWallet.loading"
                @click="fishWallet.refresh(true)"
              >
                <RefreshCw :size="15" :class="{ spinning: fishWallet.loading }" />
              </ShButton>
              <ShButton
                variant="ghost"
                size="icon-sm"
                aria-label="关闭"
                @click="fishWallet.closeWalletModal()"
              >
                <X :size="16" />
              </ShButton>
            </div>
          </header>

          <div class="fw-body">
            <!-- 1. 钱包资产主卡 -->
            <div class="fw-hero-card">
              <template v-if="!fishWallet.signedIn">
                <div class="fw-guest">
                  <div>
                    <h4>登录解锁小鱼干钱包</h4>
                    <p>澜音官方模型需登录并充值小鱼干使用；自带 Key 可免登录直连。</p>
                  </div>
                  <ShButton variant="brand" size="sm" @click="handleLogin">
                    立即登录澜音账号
                  </ShButton>
                </div>
              </template>

              <template v-else>
                <div class="fw-hero-top">
                  <div class="fw-hero-label">
                    <span>可用小鱼干余额</span>
                    <span class="fw-status-pill" :class="statusBadge.cls">
                      {{ statusBadge.text }}
                    </span>
                  </div>
                  <div class="fw-balance-line">
                    <span class="fw-balance-num">{{ formatFishAmount(displayBalanceMilli) }}</span>
                    <span class="fw-balance-unit">小鱼干</span>
                  </div>
                  <p class="fw-hero-hint" :class="{ danger: fishWallet.isFrozen }">
                    {{
                      fishWallet.isFrozen
                        ? fishWallet.wallet?.freezeReason || '当前钱包已冻结，暂无法发起对话。'
                        : fishWallet.hasSufficientBalance
                          ? '无需配置，开箱即用，按实际对话与搜索用量扣小鱼干。'
                          : '新账号无免费赠送，充值小鱼干后即可使用澜音官方对话；自带 Key 不受限制。'
                    }}
                  </p>
                </div>

                <div class="fw-metrics">
                  <div class="metric">
                    <span class="m-label">累计充值</span>
                    <span class="m-val">{{
                      formatFishAmount(fishWallet.wallet?.totalRechargedMilli ?? 0)
                    }}</span>
                  </div>
                  <div class="metric">
                    <span class="m-label">人工入账</span>
                    <span class="m-val">{{
                      formatFishAmount(fishWallet.wallet?.totalAdminAddedMilli ?? 0)
                    }}</span>
                  </div>
                  <div class="metric">
                    <span class="m-label">累计消耗</span>
                    <span class="m-val">{{
                      formatFishAmount(fishWallet.wallet?.totalConsumedMilli ?? 0)
                    }}</span>
                  </div>
                </div>
              </template>
            </div>

            <!-- 2. 充值档位卡片（1 / 2 / 3 枚叠放小鱼干图标） -->
            <div class="fw-section-head">
              <span>充值小鱼干</span>
              <span class="sub">{{ USE_MOCK_FISH ? '支付待接入 · Mock 体验' : '按需充值 · 不过期' }}</span>
            </div>

            <div class="fw-pkg-grid">
              <button
                v-for="pkg in fishWallet.packages"
                :key="pkg.id"
                type="button"
                class="fw-pkg-card"
                :class="{
                  featured: Boolean(pkg.badge),
                  selected: selectedPkg?.id === pkg.id
                }"
                @mouseenter="hoveredPkgId = pkg.id"
                @mouseleave="hoveredPkgId = null"
                @click="selectedPkg = pkg"
              >
                <span class="pkg-title">{{ pkg.title }}</span>
                <div class="pkg-coins">
                  <StackedFishCoins
                    :count="coinStackCountForMilli(pkg.fishAmountMilli)"
                    :base-size="32"
                    :spread="hoveredPkgId === pkg.id || selectedPkg?.id === pkg.id"
                  />
                </div>
                <span class="pkg-amount">{{ formatFishAmount(pkg.fishAmountMilli, 0) }} 小鱼干</span>
                <div class="pkg-price-row">
                  <span class="pkg-price">¥{{ formatYuanPrice(pkg.priceCents) }}</span>
                  <span v-if="pkg.badge" class="pkg-badge">{{ pkg.badge }}</span>
                </div>
              </button>
            </div>

            <!-- 选中套餐操作栏 -->
            <Transition name="fw-expand">
              <div v-if="selectedPkg" class="fw-confirm-bar">
                <div class="confirm-left">
                  <StackedFishCoins
                    :count="coinStackCountForMilli(selectedPkg.fishAmountMilli)"
                    :base-size="26"
                  />
                  <div>
                    <div class="confirm-title">{{ selectedPkg.title }}</div>
                    <div class="confirm-sub">
                      到账 {{ formatFishAmount(selectedPkg.fishAmountMilli, 0) }} 小鱼干 · ¥{{
                        formatYuanPrice(selectedPkg.priceCents)
                      }}
                    </div>
                  </div>
                </div>
                <div class="confirm-actions">
                  <template v-if="!fishWallet.signedIn">
                    <ShButton variant="brand" size="sm" @click="handleLogin">登录后充值</ShButton>
                  </template>
                  <template v-else>
                    <ShButton
                      v-if="ALLOW_MOCK_SANDBOX_TOPUP"
                      variant="secondary"
                      size="sm"
                      :loading="fishWallet.topupBusy"
                      @click="handleMockRecharge(selectedPkg)"
                    >
                      Mock 模拟到账
                    </ShButton>
                    <ShButton variant="brand" size="sm" @click="handlePayClick">
                      支付 ¥{{ formatYuanPrice(selectedPkg.priceCents) }}
                    </ShButton>
                  </template>
                </div>
              </div>
            </Transition>

            <!-- 3. 小鱼干明细流水 -->
            <div class="fw-section-head">
              <span>小鱼干明细</span>
              <ShSegmented
                :model-value="fishWallet.ledgerFilter"
                :options="filterOptions"
                size="sm"
                @update:model-value="(v) => fishWallet.setLedgerFilter(v as FishLedgerFilter)"
              />
            </div>

            <div class="fw-ledger-box">
              <div v-if="!fishWallet.signedIn || fishWallet.ledgers.length === 0" class="fw-empty">
                {{ fishWallet.signedIn ? '暂无小鱼干流水记录' : '登录澜音账号后可查看充值与消耗明细' }}
              </div>
              <template v-else>
                <div v-for="item in fishWallet.ledgers" :key="item.id" class="fw-ledger-row">
                  <div class="ledger-icon" :class="{ pos: item.deltaMilli >= 0 }">
                    <FishIcon
                      :size="19"
                      :variant="item.type === 'ai_consume' ? 'icon-face' : 'coin-face'"
                    />
                  </div>
                  <div class="ledger-main">
                    <div class="ledger-remark">{{ formatLedgerRemark(item.remark) }}</div>
                    <div class="ledger-meta">
                      {{ formatLedgerTime(item.createdAt) }}
                      <template v-if="formatLedgerTokenMeta(item)">
                        · {{ formatLedgerTokenMeta(item) }}
                      </template>
                    </div>
                  </div>
                  <div class="ledger-num">
                    <span class="delta" :class="{ pos: item.deltaMilli >= 0 }">
                      {{ ledgerSignLabel(item) }}
                    </span>
                    <span class="after">余 {{ formatFishAmount(item.balanceAfterMilli) }}</span>
                  </div>
                </div>
                <button
                  v-if="fishWallet.hasMoreLedger"
                  type="button"
                  class="fw-load-more"
                  :disabled="fishWallet.loadingLedger"
                  @click="fishWallet.loadMoreLedger()"
                >
                  {{ fishWallet.loadingLedger ? '加载中…' : '加载更多记录' }}
                </button>
              </template>
            </div>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped lang="scss">
.fw-overlay {
  position: fixed;
  inset: 0;
  z-index: 2400;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(12, 14, 20, 0.48);
  backdrop-filter: blur(8px);
}

.fw-dialog {
  width: 100%;
  max-width: 620px;
  max-height: min(86vh, 760px);
  display: flex;
  flex-direction: column;
  border-radius: 20px;
  background: var(--td-bg-color-container, #fff);
  color: var(--td-text-color-primary, #16181d);
  border: 1px solid var(--td-component-stroke, rgba(0, 0, 0, 0.08));
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.24);
  overflow: hidden;
}

.fw-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 15px 18px;
  border-bottom: 1px solid var(--td-component-stroke, rgba(0, 0, 0, 0.06));
}

.fw-title-wrap {
  display: flex;
  align-items: center;
  gap: 9px;

  h3 {
    margin: 0;
    font-size: 16px;
    font-weight: 700;
  }
}

.fw-env-tag {
  font-size: 10.5px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(250, 142, 115, 0.14);
  color: #c24a2e;
}

.fw-header-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.spinning {
  animation: fwSpin 0.8s linear infinite;
}

@keyframes fwSpin {
  to {
    transform: rotate(360deg);
  }
}

.fw-body {
  padding: 16px 18px 20px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.fw-hero-card {
  border-radius: 16px;
  padding: 16px 18px;
  background: linear-gradient(145deg, rgba(255, 244, 228, 0.92), rgba(255, 250, 242, 0.96));
  border: 1px solid rgba(246, 185, 142, 0.48);
}

.fw-guest {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;

  h4 {
    margin: 0 0 4px;
    font-size: 15px;
    font-weight: 700;
  }

  p {
    margin: 0;
    font-size: 12.5px;
    color: var(--td-text-color-secondary, #667085);
  }
}

.fw-hero-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12.5px;
  color: #7c624e;
}

.fw-status-pill {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 9px;
  border-radius: 999px;

  &.ok {
    background: rgba(43, 165, 91, 0.14);
    color: #1f8a49;
  }
  &.warn {
    background: rgba(217, 130, 11, 0.15);
    color: #b76a00;
  }
  &.danger {
    background: rgba(229, 72, 77, 0.15);
    color: #c93338;
  }
}

.fw-balance-line {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin-top: 6px;
}

.fw-balance-num {
  font-size: 32px;
  font-weight: 800;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
  color: #2c1e16;
}

.fw-balance-unit {
  font-size: 13px;
  color: #7c624e;
}

.fw-hero-hint {
  margin: 6px 0 0;
  font-size: 12px;
  color: #7c624e;

  &.danger {
    color: #c93338;
  }
}

.fw-metrics {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid rgba(154, 80, 50, 0.14);
}

.metric {
  display: flex;
  flex-direction: column;
  gap: 2px;

  .m-label {
    font-size: 11px;
    color: #8c705a;
  }

  .m-val {
    font-size: 14.5px;
    font-weight: 700;
    color: #2c1e16;
    font-variant-numeric: tabular-nums;
  }
}

.fw-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 600;
  color: var(--td-text-color-secondary, #667085);

  .sub {
    font-size: 11.5px;
    font-weight: 400;
  }
}

.fw-pkg-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}

.fw-pkg-card {
  appearance: none;
  border-radius: 16px;
  padding: 14px 10px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  background: var(--td-bg-color-secondarycontainer, #f7f8fa);
  border: 1.2px solid var(--td-component-stroke, rgba(0, 0, 0, 0.08));
  cursor: pointer;
  color: inherit;
  transition:
    transform 0.15s cubic-bezier(0.22, 1, 0.36, 1),
    border-color 0.16s ease,
    box-shadow 0.16s ease;

  &:hover {
    transform: translateY(-2px);
    border-color: rgba(242, 107, 78, 0.55);
  }

  &:active {
    transform: scale(0.97);
  }

  &.featured {
    border-color: rgba(242, 107, 78, 0.45);
  }

  &.selected {
    border-color: #f26b4e;
    box-shadow: 0 0 0 3px rgba(242, 107, 78, 0.18);
  }
}

.pkg-title {
  font-size: 11.5px;
  color: var(--td-text-color-secondary, #667085);
}

.pkg-coins {
  height: 38px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.pkg-amount {
  font-size: 15px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.pkg-price-row {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.pkg-price {
  font-size: 13px;
  font-weight: 700;
  color: #f26b4e;
  font-variant-numeric: tabular-nums;
}

.pkg-badge {
  font-size: 10px;
  font-weight: 600;
  padding: 1.5px 6px;
  border-radius: 999px;
  background: rgba(242, 107, 78, 0.14);
  color: #d95236;
}

.fw-confirm-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border-radius: 14px;
  background: rgba(250, 142, 115, 0.1);
  border: 1px solid rgba(250, 142, 115, 0.36);
}

.confirm-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.confirm-title {
  font-size: 13.5px;
  font-weight: 700;
}

.confirm-sub {
  font-size: 12px;
  color: var(--td-text-color-secondary, #667085);
}

.confirm-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.fw-ledger-box {
  border-radius: 14px;
  border: 1px solid var(--td-component-stroke, rgba(0, 0, 0, 0.08));
  overflow: hidden;
}

.fw-empty {
  padding: 24px 16px;
  text-align: center;
  font-size: 12.5px;
  color: var(--td-text-color-secondary, #667085);
}

.fw-ledger-row {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 11px 14px;
  border-bottom: 1px solid var(--td-component-stroke, rgba(0, 0, 0, 0.06));

  &:last-child {
    border-bottom: none;
  }
}

.ledger-icon {
  width: 30px;
  height: 30px;
  border-radius: 9px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(14, 165, 233, 0.12);

  &.pos {
    background: rgba(43, 165, 91, 0.14);
  }
}

.ledger-main {
  flex: 1;
  min-width: 0;
}

.ledger-remark {
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ledger-meta {
  font-size: 11px;
  color: var(--td-text-color-secondary, #667085);
}

.ledger-num {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  font-variant-numeric: tabular-nums;

  .delta {
    font-size: 13.5px;
    font-weight: 700;

    &.pos {
      color: #2ba55b;
    }
  }

  .after {
    font-size: 10.5px;
    color: var(--td-text-color-secondary, #667085);
  }
}

.fw-load-more {
  width: 100%;
  border: none;
  background: transparent;
  padding: 10px;
  font-size: 12.5px;
  color: var(--td-brand-color, #006eff);
  cursor: pointer;

  &:hover {
    background: var(--td-bg-color-container-hover, rgba(0, 0, 0, 0.03));
  }
}

.fw-modal-enter-active,
.fw-modal-leave-active {
  transition: opacity 0.18s ease;
  .fw-dialog {
    transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
  }
}
.fw-modal-enter-from,
.fw-modal-leave-to {
  opacity: 0;
  .fw-dialog {
    transform: scale(0.95) translateY(8px);
  }
}

.fw-expand-enter-active,
.fw-expand-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}
.fw-expand-enter-from,
.fw-expand-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>

<style lang="scss">
:root[theme-mode='dark'] .fw-dialog,
.dark .fw-dialog {
  .fw-hero-card {
    background: linear-gradient(145deg, rgba(250, 142, 115, 0.14), rgba(38, 34, 42, 0.94));
    border-color: rgba(250, 142, 115, 0.3);
  }

  .fw-balance-num,
  .metric .m-val {
    color: #fff6ea;
  }

  .fw-hero-label,
  .fw-balance-unit,
  .fw-hero-hint,
  .metric .m-label {
    color: rgba(255, 232, 204, 0.72);
  }

  .fw-hero-hint.danger {
    color: #ff8e8e;
  }

  .fw-metrics {
    border-top-color: rgba(255, 214, 180, 0.14);
  }

  .fw-status-pill.ok {
    color: #5ee08d;
  }

  .fw-status-pill.warn {
    background: rgba(255, 184, 77, 0.18);
    color: #ffc46b;
  }

  .fw-status-pill.danger {
    color: #ff8e8e;
  }

  .fw-env-tag {
    background: rgba(250, 142, 115, 0.18);
    color: #ffb4a0;
  }
}
</style>
