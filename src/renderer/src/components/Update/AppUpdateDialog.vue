<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
  RadioGroupIndicator,
  RadioGroupItem,
  RadioGroupRoot
} from 'reka-ui'
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Download,
  Globe,
  HardDriveDownload,
  Package,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Wifi,
  WifiOff,
  X,
  Zap
} from 'lucide-vue-next'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import {
  appUpdateDialogState,
  closeAppUpdateDialog,
  confirmAppUpdateAction,
  enterUpdateConfigureStep,
  reprobeUpdateMirrors,
  returnToUpdateOverview
} from '@renderer/services/autoUpdateService'
import { runStaggerReveal, useFluidShellHeight } from '@renderer/composables/useAppleFluidMotion'

const state = appUpdateDialogState

const bodyShellRef = ref<HTMLElement | null>(null)
const bodyInnerRef = ref<HTMLElement | null>(null)
const isOpenRef = computed(() => state.visible)
const stepTransitionName = ref<'au-step-forward' | 'au-step-back'>('au-step-forward')
let activeGsapCtx: ReturnType<typeof runStaggerReveal> = null

useFluidShellHeight(bodyShellRef, bodyInnerRef, isOpenRef, {
  reservePx: 165
})

watch(
  () => state.scene,
  (next, prev) => {
    if (next === 'configure' && prev !== 'configure') {
      stepTransitionName.value = 'au-step-forward'
    } else if (prev === 'configure' && next !== 'configure') {
      stepTransitionName.value = 'au-step-back'
    }
  }
)

watch(
  () => [state.probingMirrors, state.mirrors.length] as const,
  async ([probing, len], [wasProbing]) => {
    if (!probing && wasProbing && len > 0) {
      await nextTick()
      activeGsapCtx?.revert()
      activeGsapCtx = runStaggerReveal(bodyInnerRef.value, '.au-mirror-item', {
        y: 12,
        stagger: 0.038,
        duration: 0.38
      })
    }
  }
)

onBeforeUnmount(() => {
  activeGsapCtx?.revert()
})

function onStageEnter(el: Element) {
  activeGsapCtx?.revert()
  activeGsapCtx = runStaggerReveal(
    el as HTMLElement,
    '.au-mode-card, .au-mirror-item, .au-notes-card, .au-ready-banner',
    { y: 10, stagger: 0.04, duration: 0.36 }
  )
}

const releaseDateText = computed(() => {
  const raw = state.updateInfo?.pub_date
  if (!raw) return ''
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return raw
  return d.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  })
})

const renderedNotesHtml = computed(() => {
  const source = (state.updateInfo?.notes || '').trim()
  if (!source) return '<p class="empty-note">本次更新包含性能优化与体验改进。</p>'
  try {
    const html = marked.parse(source, { async: false, gfm: true, breaks: true }) as string
    return DOMPurify.sanitize(html)
  } catch {
    return DOMPurify.sanitize(`<pre>${source}</pre>`)
  }
})

const headerSubtitle = computed(() => {
  switch (state.scene) {
    case 'downloaded':
      return '更新包已准备就绪'
    case 'ready-file':
      return '安装包已下载至本地'
    case 'resume':
      return '检测到已暂停的更新任务'
    case 'configure':
      return '选择更新模式与最快下载节点'
    default:
      return '发现新版本软件更新'
  }
})

const primaryActionKey = computed(() => {
  if (state.scene === 'configure') {
    return `${state.scene}-${state.probingMirrors && state.mirrors.length === 0 ? 'probing' : state.selectedMode}`
  }
  return state.scene
})

const availableMirrorCount = computed(() => state.mirrors.filter((m) => m.ms != null).length)

const maxMirrorLatency = computed(() => {
  const valid = state.mirrors.map((m) => m.ms).filter((ms): ms is number => ms != null && ms > 0)
  return valid.length ? Math.max(...valid, 600) : 1000
})

function formatMirrorTitle(url: string): string {
  if (!url) return 'GitHub 官方直连'
  try {
    const parsed = new URL(url)
    return parsed.host
  } catch {
    return url.replace(/^https?:\/\//, '').replace(/\/+$/, '')
  }
}

function formatMirrorSub(url: string): string {
  if (!url) return '直接连接 GitHub Releases 源站下载'
  return url.replace(/\/+$/, '')
}

function latencyTier(ms: number | null): 'fast' | 'good' | 'slow' | 'timeout' {
  if (ms == null) return 'timeout'
  if (ms < 260) return 'fast'
  if (ms < 750) return 'good'
  return 'slow'
}

function latencyLabel(ms: number | null): string {
  if (ms == null) return '超时 · 备用'
  if (ms < 260) return `极速 · ${ms} ms`
  if (ms < 750) return `良好 · ${ms} ms`
  return `${ms} ms`
}

function latencyBarPercent(ms: number | null): number {
  if (ms == null) return 0
  const ratio = 1 - Math.min(0.85, ms / (maxMirrorLatency.value * 1.15))
  return Math.round(Math.max(18, Math.min(100, ratio * 100)))
}

function handleOpenChange(open: boolean) {
  if (!open) {
    closeAppUpdateDialog()
  }
}

watch(
  () => state.selectedMirrorIndex,
  (val) => {
    if (val < 0 && state.mirrors.length > 0) {
      state.selectedMirrorIndex = 0
    }
  }
)
</script>

<template>
  <DialogRoot :open="state.visible" @update:open="handleOpenChange">
    <DialogPortal>
      <Transition name="apple-overlay">
        <DialogOverlay v-if="state.visible" class="au-overlay" />
      </Transition>

      <Transition name="apple-sheet">
        <DialogContent
          v-if="state.visible"
          class="au-dialog"
          :class="{ 'is-compact': state.scene === 'downloaded' && !state.updateInfo }"
          @escape-key-down="closeAppUpdateDialog"
        >
          <!-- 顶部栏 -->
          <header class="au-header">
            <div class="au-hero">
              <Transition name="au-icon-morph" mode="out-in">
                <button
                  v-if="state.scene === 'configure'"
                  key="back"
                  type="button"
                  class="au-back-btn"
                  title="返回更新说明"
                  @click="returnToUpdateOverview"
                >
                  <ArrowLeft :size="16" />
                </button>
                <div
                  v-else
                  key="app-icon"
                  class="au-app-icon"
                  :class="{ 'is-probing-glow': state.probingMirrors }"
                >
                  <img src="/logo.svg" alt="Ceru Music" />
                  <span class="au-icon-badge" :class="`is-${state.scene}`">
                    <CheckCircle2
                      v-if="state.scene === 'downloaded' || state.scene === 'ready-file'"
                      :size="12"
                    />
                    <RotateCcw v-else-if="state.scene === 'resume'" :size="12" />
                    <Sparkles v-else :size="12" />
                  </span>
                </div>
              </Transition>

              <div class="au-title-wrap">
                <Transition name="au-fade-slide" mode="out-in">
                  <div :key="headerSubtitle" class="au-eyebrow">{{ headerSubtitle }}</div>
                </Transition>
                <DialogTitle class="au-title">
                  <span>Ceru Music</span>
                  <span v-if="state.updateInfo?.name" class="au-version-pill">
                    {{ state.updateInfo.name }}
                  </span>
                </DialogTitle>
                <DialogDescription class="au-meta-row">
                  <span v-if="releaseDateText" class="au-meta-item">
                    <Calendar :size="12" />
                    <span>{{ releaseDateText }}</span>
                  </span>
                  <span v-if="state.updateInfo?.supportsDifferential" class="au-feature-tag">
                    <Zap :size="11" />
                    <span>支持静默差分更新</span>
                  </span>
                </DialogDescription>
              </div>
            </div>

            <DialogClose as-child>
              <button type="button" class="au-close-btn" aria-label="关闭">
                <X :size="16" />
              </button>
            </DialogClose>
          </header>

          <!-- 动态高度自适应外壳 + 左右丝滑步骤切换 -->
          <div ref="bodyShellRef" class="au-body-shell">
            <div ref="bodyInnerRef" class="au-body-inner">
              <Transition :name="stepTransitionName" mode="out-in" @enter="onStageEnter">
                <!-- 场景 A: 下载完成（无详细 notes 时的精简重启卡） -->
                <div
                  v-if="state.scene === 'downloaded' && !state.updateInfo?.notes"
                  key="downloaded-compact"
                  class="au-stage"
                >
                  <div class="au-ready-banner">
                    <div class="au-ready-icon">
                      <CheckCircle2 :size="24" />
                    </div>
                    <div class="au-ready-copy">
                      <h4>新版本已准备就绪</h4>
                      <p>
                        更新包已完成下载与校验，立即重启应用即可完成升级，你的歌单与播放记录均会完整保留。
                      </p>
                    </div>
                  </div>
                </div>

                <!-- 场景 B: 更新概览 / 暂停恢复 / 本地已就绪 -->
                <div
                  v-else-if="state.scene !== 'configure'"
                  key="overview-stage"
                  class="au-stage"
                >
                  <div v-if="state.scene === 'resume'" class="au-status-callout is-amber">
                    <RotateCcw :size="15" />
                    <span>检测到上一次未完成的更新下载任务，可从断点处继续后台下载。</span>
                  </div>
                  <div
                    v-else-if="state.scene === 'ready-file' || state.scene === 'downloaded'"
                    class="au-status-callout is-green"
                  >
                    <CheckCircle2 :size="15" />
                    <span>新版本安装包已准备就绪，随时可以重启完成安装。</span>
                  </div>

                  <div class="au-section-head">
                    <span class="au-section-label">更新内容</span>
                  </div>
                  <div class="au-notes-card">
                    <div class="au-markdown" v-html="renderedNotesHtml"></div>
                  </div>
                </div>

                <!-- 场景 C: 更新方式 + 镜像并发测速选择 -->
                <div v-else key="configure-stage" class="au-stage">
                  <!-- 1. 更新方式选择（仅当该版本支持差分更新时展示） -->
                  <div v-if="state.updateInfo?.supportsDifferential" class="au-config-block">
                    <div class="au-section-head">
                      <span class="au-section-label">更新方式</span>
                    </div>
                    <RadioGroupRoot
                      v-model="state.selectedMode"
                      class="au-mode-grid"
                      aria-label="选择更新方式"
                    >
                      <RadioGroupItem value="differential" class="au-mode-card">
                        <div class="au-mode-top">
                          <div class="au-mode-icon is-zap">
                            <Zap :size="15" />
                          </div>
                          <span class="au-mode-badge">推荐</span>
                          <span class="au-radio-ring">
                            <RadioGroupIndicator class="au-radio-dot" />
                          </span>
                        </div>
                        <div class="au-mode-title">静默差分更新</div>
                        <div class="au-mode-desc">仅下载变更数据块，体积小、速度极快</div>
                      </RadioGroupItem>

                      <RadioGroupItem value="full" class="au-mode-card">
                        <div class="au-mode-top">
                          <div class="au-mode-icon is-pkg">
                            <Package :size="15" />
                          </div>
                          <span class="au-radio-ring">
                            <RadioGroupIndicator class="au-radio-dot" />
                          </span>
                        </div>
                        <div class="au-mode-title">全量安装包</div>
                        <div class="au-mode-desc">下载完整安装程序覆盖升级，稳妥兜底</div>
                      </RadioGroupItem>
                    </RadioGroupRoot>
                  </div>

                  <!-- 2. 下载线路测速列表 -->
                  <div class="au-config-block au-mirror-block">
                    <div class="au-section-head">
                      <div class="au-section-title-left">
                        <span class="au-section-label">下载节点测速</span>
                        <Transition name="au-fade-slide" mode="out-in">
                          <span
                            v-if="state.probingMirrors"
                            key="probing"
                            class="au-probe-pill is-probing"
                          >
                            <span class="au-radar-dot"></span>
                            正在并发测速…
                          </span>
                          <span v-else key="done" class="au-probe-pill">
                            可用 {{ availableMirrorCount }}/{{ state.mirrors.length }} · 已优选最快节点
                          </span>
                        </Transition>
                      </div>

                      <button
                        type="button"
                        class="au-reprobe-btn"
                        :disabled="state.probingMirrors"
                        @click="reprobeUpdateMirrors"
                      >
                        <RefreshCw :size="12.5" :class="{ 'is-spin': state.probingMirrors }" />
                        <span>{{ state.probingMirrors ? '测速中' : '重新测速' }}</span>
                      </button>
                    </div>

                    <Transition name="au-list-swap" mode="out-in">
                      <!-- 测速骨架加载态 -->
                      <div
                        v-if="state.probingMirrors && state.mirrors.length === 0"
                        key="skeleton"
                        class="au-probe-skeleton"
                      >
                        <div
                          v-for="idx in 4"
                          :key="idx"
                          class="au-skeleton-row"
                          :style="{ '--sk-delay': `${(idx - 1) * 90}ms` }"
                        >
                          <div class="au-sk-circle"></div>
                          <div class="au-sk-lines">
                            <div class="au-sk-line is-w1"></div>
                            <div class="au-sk-line is-w2"></div>
                          </div>
                          <div class="au-sk-pill"></div>
                        </div>
                      </div>

                      <!-- 测速结果单选列表 -->
                      <RadioGroupRoot
                        v-else
                        key="mirror-list"
                        :model-value="String(state.selectedMirrorIndex)"
                        class="au-mirror-list"
                        aria-label="选择下载节点"
                        @update:model-value="(v) => (state.selectedMirrorIndex = Number(v))"
                      >
                        <RadioGroupItem
                          v-for="(item, index) in state.mirrors"
                          :key="(item.url || 'direct') + index"
                          :value="String(index)"
                          class="au-mirror-item"
                          :class="{ 'is-timeout': item.ms == null }"
                        >
                          <span class="au-radio-ring">
                            <RadioGroupIndicator class="au-radio-dot" />
                          </span>

                          <div
                            class="au-mirror-node-icon"
                            :class="{
                              'is-direct': item.url === '',
                              'is-probing': state.probingMirrors
                            }"
                          >
                            <Globe v-if="item.url === ''" :size="15" />
                            <HardDriveDownload v-else :size="15" />
                          </div>

                          <div class="au-mirror-info">
                            <div class="au-mirror-name-row">
                              <span class="au-mirror-name">{{ formatMirrorTitle(item.url) }}</span>
                              <span
                                v-if="index === state.fastestMirrorIndex && item.ms != null"
                                class="au-fastest-tag"
                              >
                                最快
                              </span>
                              <span v-else-if="item.url === ''" class="au-origin-tag">源站</span>
                            </div>
                            <div class="au-mirror-url">{{ formatMirrorSub(item.url) }}</div>
                          </div>

                          <div class="au-mirror-metrics">
                            <span class="au-latency-badge" :class="`tier-${latencyTier(item.ms)}`">
                              <WifiOff v-if="item.ms == null" :size="11.5" />
                              <Wifi v-else :size="11.5" />
                              <span>{{ latencyLabel(item.ms) }}</span>
                            </span>
                            <div v-if="item.ms != null" class="au-signal-track" aria-hidden="true">
                              <div
                                class="au-signal-fill"
                                :class="`tier-${latencyTier(item.ms)}`"
                                :style="{ width: latencyBarPercent(item.ms) + '%' }"
                              ></div>
                            </div>
                          </div>
                        </RadioGroupItem>
                      </RadioGroupRoot>
                    </Transition>
                  </div>
                </div>
              </Transition>
            </div>
          </div>

          <!-- Apple 风格底栏 -->
          <footer class="au-footer">
            <button type="button" class="au-btn is-secondary" @click="closeAppUpdateDialog">
              {{
                state.scene === 'downloaded' || state.scene === 'ready-file'
                  ? '稍后安装'
                  : state.scene === 'configure'
                    ? '取消'
                    : '稍后提醒'
              }}
            </button>

            <Transition name="au-btn-morph" mode="out-in">
              <button
                v-if="state.scene === 'available'"
                key="go-config"
                type="button"
                class="au-btn is-primary"
                @click="enterUpdateConfigureStep"
              >
                <Download :size="14.5" />
                <span>测速并选择下载</span>
              </button>

              <button
                v-else-if="state.scene === 'configure'"
                :key="primaryActionKey"
                type="button"
                class="au-btn is-primary"
                :disabled="state.probingMirrors && state.mirrors.length === 0"
                @click="confirmAppUpdateAction"
              >
                <Download :size="14.5" />
                <span>
                  {{
                    state.probingMirrors && state.mirrors.length === 0
                      ? '正在测速节点…'
                      : state.updateInfo?.supportsDifferential &&
                          state.selectedMode === 'differential'
                        ? '开始静默差分下载'
                        : '开始下载更新'
                  }}
                </span>
              </button>

              <button
                v-else-if="state.scene === 'resume'"
                key="resume"
                type="button"
                class="au-btn is-primary"
                @click="confirmAppUpdateAction"
              >
                <RotateCcw :size="14.5" />
                <span>继续下载</span>
              </button>

              <button
                v-else
                key="install"
                type="button"
                class="au-btn is-primary"
                @click="confirmAppUpdateAction"
              >
                <Sparkles :size="14.5" />
                <span>{{ state.scene === 'downloaded' ? '立即重启并更新' : '立即安装更新' }}</span>
              </button>
            </Transition>
          </footer>
        </DialogContent>
      </Transition>
    </DialogPortal>
  </DialogRoot>
</template>

<style lang="scss">
.au-overlay {
  position: fixed;
  inset: 0;
  z-index: 2600;
  background: rgba(10, 14, 22, 0.44);
  backdrop-filter: blur(10px) saturate(140%);
  -webkit-backdrop-filter: blur(10px) saturate(140%);
}

.au-dialog {
  --au-surface: color-mix(in srgb, var(--td-bg-color-container, #ffffff) 94%, transparent);
  --au-surface-subtle: var(--td-bg-color-secondarycontainer, rgba(120, 128, 142, 0.08));
  --au-border: color-mix(in srgb, var(--td-component-border, rgba(0, 0, 0, 0.1)) 75%, transparent);
  --au-text-1: var(--td-text-color-primary, #1d1d1f);
  --au-text-2: var(--td-text-color-secondary, #6e6e73);
  --au-text-3: var(--td-text-color-placeholder, #86868b);
  --au-accent: var(--td-brand-color, #007aff);
  --au-accent-soft: color-mix(in srgb, var(--au-accent) 12%, transparent);

  position: fixed;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  z-index: 2601;
  width: min(560px, calc(100vw - 36px));
  max-height: min(86vh, 740px);
  display: flex;
  flex-direction: column;
  background: var(--au-surface);
  backdrop-filter: blur(28px) saturate(180%);
  -webkit-backdrop-filter: blur(28px) saturate(180%);
  border-radius: 22px;
  border: 1px solid var(--au-border);
  box-shadow:
    0 32px 80px -12px rgba(0, 0, 0, 0.34),
    0 8px 24px -4px rgba(0, 0, 0, 0.14),
    0 1px 0 rgba(255, 255, 255, 0.12) inset;
  color: var(--au-text-1);
  overflow: hidden;
  outline: none;
  -webkit-app-region: no-drag;
  transition: width 0.34s cubic-bezier(0.16, 1, 0.3, 1);

  &.is-compact {
    width: min(460px, calc(100vw - 36px));
  }
}

.au-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  padding: 22px 22px 16px;
  border-bottom: 1px solid color-mix(in srgb, var(--au-border) 65%, transparent);
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--au-accent) 5%, transparent) 0%,
    transparent 100%
  );
  flex-shrink: 0;
}

.au-hero {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
  flex: 1;
}

.au-app-icon {
  position: relative;
  width: 50px;
  height: 50px;
  border-radius: 13px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  background: linear-gradient(145deg, rgba(255, 255, 255, 0.18), rgba(255, 255, 255, 0.04));
  border: 1px solid var(--au-border);
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.08);

  img {
    width: 34px;
    height: 34px;
    object-fit: contain;
  }

  .au-icon-badge {
    position: absolute;
    right: -4px;
    bottom: -4px;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: var(--au-accent);
    color: #fff;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.22);
    border: 2px solid var(--td-bg-color-container, #fff);

    &.is-downloaded,
    &.is-ready-file {
      background: #34c759;
    }

    &.is-resume {
      background: #ff9f0a;
    }
  }
}

.au-back-btn {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  border: 1px solid var(--au-border);
  background: var(--au-surface-subtle);
  color: var(--au-text-1);
  display: grid;
  place-items: center;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color 0.18s ease,
    transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);

  &:hover {
    background: color-mix(in srgb, var(--au-text-1) 9%, transparent);
    transform: translateX(-2px);
  }

  &:active {
    transform: scale(0.93);
  }
}

.au-title-wrap {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.au-eyebrow {
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--au-accent);
}

.au-title {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.3;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  color: var(--au-text-1);
}

.au-version-pill {
  font-size: 12px;
  font-weight: 600;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--au-accent-soft);
  color: var(--au-accent);
  font-variant-numeric: tabular-nums;
}

.au-meta-row {
  margin: 1px 0 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 12px;
  color: var(--au-text-2);
}

.au-meta-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.au-feature-tag {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  color: #16a34a;
  background: rgba(34, 197, 94, 0.12);
}

:root[data-theme='dark'] .au-feature-tag {
  color: #4ade80;
  background: rgba(74, 222, 128, 0.14);
}

.au-close-btn {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: none;
  background: var(--au-surface-subtle);
  color: var(--au-text-2);
  display: grid;
  place-items: center;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color 0.16s ease,
    color 0.16s ease,
    transform 0.18s cubic-bezier(0.34, 1.56, 0.64, 1);

  &:hover {
    background: color-mix(in srgb, var(--au-text-1) 12%, transparent);
    color: var(--au-text-1);
    transform: scale(1.06);
  }

  &:active {
    transform: scale(0.92);
  }
}

/* GSAP 动态高度过渡外壳：纯裁切容器，绝不产生外层第二条滚动条 */
.au-body-shell {
  overflow: hidden;
  will-change: height;
}

.au-body-inner {
  padding: 16px 22px 18px;
}

.au-stage {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.au-ready-banner {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  padding: 16px;
  border-radius: 16px;
  background: var(--au-surface-subtle);
  border: 1px solid var(--au-border);

  .au-ready-icon {
    width: 42px;
    height: 42px;
    border-radius: 12px;
    display: grid;
    place-items: center;
    flex-shrink: 0;
    color: #34c759;
    background: rgba(52, 199, 89, 0.13);
  }

  .au-ready-copy {
    h4 {
      margin: 0 0 5px;
      font-size: 15px;
      font-weight: 600;
    }
    p {
      margin: 0;
      font-size: 13px;
      line-height: 1.6;
      color: var(--au-text-2);
    }
  }
}

.au-status-callout {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 13px;
  border-radius: 12px;
  font-size: 12.5px;
  font-weight: 500;

  &.is-amber {
    color: #d97706;
    background: rgba(245, 158, 11, 0.12);
    border: 1px solid rgba(245, 158, 11, 0.24);
  }

  &.is-green {
    color: #16a34a;
    background: rgba(34, 197, 94, 0.11);
    border: 1px solid rgba(34, 197, 94, 0.24);
  }
}

:root[data-theme='dark'] .au-status-callout {
  &.is-amber {
    color: #fbbf24;
  }
  &.is-green {
    color: #4ade80;
  }
}

.au-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.au-section-title-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.au-section-label {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--au-text-2);
}

.au-notes-card {
  max-height: min(320px, calc(100dvh - 300px));
  overflow-y: auto;
  padding: 14px 16px;
  border-radius: 14px;
  background: var(--au-surface-subtle);
  border: 1px solid var(--au-border);
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--au-text-3) 38%, transparent) transparent;

  &::-webkit-scrollbar {
    width: 5px;
    background: transparent;
  }
  &::-webkit-scrollbar-track {
    background: transparent !important;
  }
  &::-webkit-scrollbar-thumb {
    background: color-mix(in srgb, var(--au-text-3) 38%, transparent);
    border-radius: 999px;
  }
}

.au-markdown {
  font-size: 13.2px;
  line-height: 1.68;
  color: var(--au-text-1);
  overflow-wrap: anywhere;

  > :first-child {
    margin-top: 0;
  }
  > :last-child {
    margin-bottom: 0;
  }

  h1,
  h2,
  h3,
  h4 {
    font-size: 14px;
    font-weight: 650;
    margin: 12px 0 6px;
  }

  p {
    margin: 6px 0;
  }

  ul,
  ol {
    margin: 6px 0;
    padding-left: 18px;
  }

  li + li {
    margin-top: 4px;
  }

  code {
    padding: 1px 5px;
    border-radius: 5px;
    font-size: 12px;
    background: color-mix(in srgb, var(--au-text-1) 8%, transparent);
  }

  .empty-note {
    color: var(--au-text-2);
  }
}

.au-config-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* 更新模式双卡 RadioGroup（Apple 弹簧按压与选中高亮） */
.au-mode-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.au-mode-card {
  appearance: none;
  text-align: left;
  padding: 13px 14px;
  border-radius: 14px;
  background: var(--au-surface-subtle);
  border: 1.5px solid var(--au-border);
  color: var(--au-text-1);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 6px;
  transition:
    border-color 0.22s cubic-bezier(0.16, 1, 0.3, 1),
    background-color 0.22s cubic-bezier(0.16, 1, 0.3, 1),
    box-shadow 0.24s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);

  &:hover {
    border-color: color-mix(in srgb, var(--au-accent) 45%, var(--au-border));
    transform: translateY(-1px);
  }

  &:active {
    transform: scale(0.978);
  }

  &[data-state='checked'] {
    border-color: var(--au-accent);
    background: color-mix(in srgb, var(--au-accent) 9%, var(--au-surface-subtle));
    box-shadow: 0 6px 18px color-mix(in srgb, var(--au-accent) 16%, transparent);
  }
}

.au-mode-top {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}

.au-mode-icon {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: grid;
  place-items: center;
  transition: transform 0.24s cubic-bezier(0.34, 1.56, 0.64, 1);

  &.is-zap {
    color: var(--au-accent);
    background: var(--au-accent-soft);
  }

  &.is-pkg {
    color: var(--au-text-2);
    background: color-mix(in srgb, var(--au-text-1) 7%, transparent);
  }
}

.au-mode-card[data-state='checked'] .au-mode-icon {
  transform: scale(1.06);
}

.au-mode-badge {
  font-size: 10.5px;
  font-weight: 600;
  padding: 1.5px 7px;
  border-radius: 999px;
  background: var(--au-accent);
  color: #fff;
}

.au-mode-top .au-radio-ring {
  margin-left: auto;
}

.au-mode-title {
  font-size: 13.5px;
  font-weight: 650;
  margin-top: 2px;
}

.au-mode-desc {
  font-size: 11.8px;
  line-height: 1.45;
  color: var(--au-text-2);
}

/* Radio 指示环（带弹性缩放圆点） */
.au-radio-ring {
  width: 17px;
  height: 17px;
  border-radius: 50%;
  border: 1.5px solid color-mix(in srgb, var(--au-text-2) 55%, transparent);
  display: grid;
  place-items: center;
  flex-shrink: 0;
  transition:
    border-color 0.2s ease,
    background-color 0.2s ease,
    transform 0.24s cubic-bezier(0.34, 1.56, 0.64, 1);
}

[data-state='checked'] > .au-radio-ring,
[data-state='checked'] .au-mode-top .au-radio-ring {
  border-color: var(--au-accent);
  background: var(--au-accent);
  transform: scale(1.06);
}

.au-radio-dot {
  width: 6.5px;
  height: 6.5px;
  border-radius: 50%;
  background: #fff;
  animation: auDotPop 0.26s cubic-bezier(0.34, 1.56, 0.64, 1);
}

/* 测速雷达波纹点 */
.au-probe-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  font-weight: 500;
  padding: 2px 8px;
  border-radius: 999px;
  color: var(--au-text-2);
  background: var(--au-surface-subtle);
  font-variant-numeric: tabular-nums;

  &.is-probing {
    color: var(--au-accent);
    background: var(--au-accent-soft);
  }
}

.au-radar-dot {
  position: relative;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;

  &::after {
    content: '';
    position: absolute;
    inset: -3px;
    border-radius: 50%;
    border: 1.5px solid currentColor;
    animation: auRadarRipple 1.35s cubic-bezier(0.16, 1, 0.3, 1) infinite;
  }
}

.au-pulse-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  animation: auPulse 1.1s ease-in-out infinite;
}

.au-reprobe-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--au-border);
  background: var(--au-surface-subtle);
  color: var(--au-text-1);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    color 0.16s ease,
    transform 0.18s cubic-bezier(0.34, 1.56, 0.64, 1);

  &:hover:not(:disabled) {
    border-color: var(--au-accent);
    color: var(--au-accent);
    transform: translateY(-0.5px);
  }

  &:active:not(:disabled) {
    transform: scale(0.95);
  }

  &:disabled {
    opacity: 0.55;
    cursor: default;
  }

  .is-spin {
    animation: auSpin 0.9s linear infinite;
  }
}

/* 骨架屏微光扫掠动效 */
.au-probe-skeleton {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 2px 0;
}

.au-skeleton-row {
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 11px 13px;
  border-radius: 13px;
  background: var(--au-surface-subtle);
  border: 1px solid var(--au-border);
  animation: auSkEnter 0.32s cubic-bezier(0.16, 1, 0.3, 1) var(--sk-delay, 0ms) backwards;

  &::after {
    content: '';
    position: absolute;
    inset: 0;
    transform: translateX(-100%);
    background: linear-gradient(
      90deg,
      transparent 0%,
      color-mix(in srgb, var(--au-text-1) 6%, transparent) 50%,
      transparent 100%
    );
    animation: auShimmer 1.5s ease-in-out infinite;
  }

  .au-sk-circle {
    width: 30px;
    height: 30px;
    border-radius: 9px;
    background: color-mix(in srgb, var(--au-text-3) 18%, transparent);
  }

  .au-sk-lines {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .au-sk-line {
    height: 9px;
    border-radius: 5px;
    background: color-mix(in srgb, var(--au-text-3) 18%, transparent);

    &.is-w1 {
      width: 44%;
    }
    &.is-w2 {
      width: 68%;
      opacity: 0.65;
    }
  }

  .au-sk-pill {
    width: 64px;
    height: 20px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--au-text-3) 18%, transparent);
  }
}

.au-mirror-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: min(250px, calc(100dvh - 410px));
  overflow-y: auto;
  padding-right: 3px;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--au-text-3) 38%, transparent) transparent;

  &::-webkit-scrollbar {
    width: 5px;
    background: transparent;
  }
  &::-webkit-scrollbar-track {
    background: transparent !important;
  }
  &::-webkit-scrollbar-thumb {
    background: color-mix(in srgb, var(--au-text-3) 38%, transparent);
    border-radius: 999px;
  }
}

.au-mirror-item {
  appearance: none;
  width: 100%;
  text-align: left;
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 10px 13px;
  border-radius: 13px;
  background: var(--au-surface-subtle);
  border: 1.5px solid var(--au-border);
  color: var(--au-text-1);
  cursor: pointer;
  transition:
    border-color 0.2s cubic-bezier(0.16, 1, 0.3, 1),
    background-color 0.2s cubic-bezier(0.16, 1, 0.3, 1),
    box-shadow 0.22s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.18s cubic-bezier(0.34, 1.56, 0.64, 1),
    opacity 0.18s ease;

  &:hover {
    border-color: color-mix(in srgb, var(--au-accent) 42%, var(--au-border));
    transform: translateY(-1px);
  }

  &:active {
    transform: scale(0.985);
  }

  &[data-state='checked'] {
    border-color: var(--au-accent);
    background: color-mix(in srgb, var(--au-accent) 9%, var(--au-surface-subtle));
    box-shadow: 0 5px 15px color-mix(in srgb, var(--au-accent) 14%, transparent);
  }

  &.is-timeout {
    opacity: 0.64;

    &[data-state='checked'] {
      opacity: 0.92;
    }
  }
}

.au-mirror-node-icon {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  color: var(--au-text-2);
  background: color-mix(in srgb, var(--au-text-1) 6%, transparent);
  transition: transform 0.22s cubic-bezier(0.34, 1.56, 0.64, 1);

  &.is-direct {
    color: var(--au-accent);
    background: var(--au-accent-soft);
  }

  &.is-probing {
    animation: auPulse 1.1s ease-in-out infinite;
  }
}

.au-mirror-item[data-state='checked'] .au-mirror-node-icon {
  transform: scale(1.06);
}

.au-mirror-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.au-mirror-name-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.au-mirror-name {
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.au-fastest-tag,
.au-origin-tag {
  flex-shrink: 0;
  font-size: 10px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
}

.au-fastest-tag {
  color: #16a34a;
  background: rgba(34, 197, 94, 0.14);
  animation: auBadgePop 0.34s cubic-bezier(0.34, 1.56, 0.64, 1);
}

:root[data-theme='dark'] .au-fastest-tag {
  color: #4ade80;
  background: rgba(74, 222, 128, 0.16);
}

.au-origin-tag {
  color: var(--au-text-2);
  background: color-mix(in srgb, var(--au-text-1) 8%, transparent);
}

.au-mirror-url {
  font-size: 11.2px;
  color: var(--au-text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.au-mirror-metrics {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
  flex-shrink: 0;
}

.au-latency-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  transition: background-color 0.25s ease, color 0.25s ease;

  &.tier-fast {
    color: #16a34a;
    background: rgba(34, 197, 94, 0.13);
  }

  &.tier-good {
    color: #d97706;
    background: rgba(245, 158, 11, 0.14);
  }

  &.tier-slow {
    color: #ea580c;
    background: rgba(234, 88, 12, 0.14);
  }

  &.tier-timeout {
    color: var(--au-text-3);
    background: color-mix(in srgb, var(--au-text-1) 6%, transparent);
    font-weight: 500;
  }
}

:root[data-theme='dark'] .au-latency-badge {
  &.tier-fast {
    color: #4ade80;
  }
  &.tier-good {
    color: #fbbf24;
  }
  &.tier-slow {
    color: #fb923c;
  }
}

.au-signal-track {
  width: 58px;
  height: 3.5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--au-text-3) 22%, transparent);
  overflow: hidden;
}

.au-signal-fill {
  height: 100%;
  border-radius: 999px;
  transform-origin: left center;
  animation: auBarGrow 0.55s cubic-bezier(0.16, 1, 0.3, 1);
  transition: width 0.4s cubic-bezier(0.16, 1, 0.3, 1);

  &.tier-fast {
    background: #22c55e;
  }
  &.tier-good {
    background: #f59e0b;
  }
  &.tier-slow {
    background: #f97316;
  }
}

/* 底栏按钮 */
.au-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 22px 18px;
  border-top: 1px solid color-mix(in srgb, var(--au-border) 65%, transparent);
  background: color-mix(in srgb, var(--au-surface-subtle) 45%, transparent);
  flex-shrink: 0;
}

.au-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 36px;
  padding: 0 18px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid transparent;
  transition:
    transform 0.18s cubic-bezier(0.34, 1.56, 0.64, 1),
    filter 0.16s ease,
    background-color 0.16s ease,
    box-shadow 0.2s ease,
    opacity 0.15s ease;

  &:hover:not(:disabled) {
    transform: translateY(-0.5px);
  }

  &:active:not(:disabled) {
    transform: scale(0.96);
  }

  &:disabled {
    opacity: 0.52;
    cursor: not-allowed;
  }

  &.is-secondary {
    background: var(--au-surface-subtle);
    border-color: var(--au-border);
    color: var(--au-text-1);

    &:hover:not(:disabled) {
      background: color-mix(in srgb, var(--au-text-1) 10%, transparent);
    }
  }

  &.is-primary {
    background: var(--au-accent);
    color: var(--td-text-color-anti, #ffffff);
    box-shadow: 0 4px 14px color-mix(in srgb, var(--au-accent) 32%, transparent);

    &:hover:not(:disabled) {
      filter: brightness(1.06);
      box-shadow: 0 6px 18px color-mix(in srgb, var(--au-accent) 42%, transparent);
    }
  }
}

@media (max-width: 520px) {
  .au-mode-grid {
    grid-template-columns: 1fr;
  }
}

/* ==================== Apple 丝滑过渡动效集 ==================== */
.apple-overlay-enter-active {
  transition: opacity 0.28s cubic-bezier(0.16, 1, 0.3, 1);
}
.apple-overlay-leave-active {
  transition: opacity 0.2s ease-in;
}
.apple-overlay-enter-from,
.apple-overlay-leave-to {
  opacity: 0;
}

.apple-sheet-enter-active {
  transition:
    opacity 0.32s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.36s cubic-bezier(0.16, 1, 0.3, 1),
    filter 0.28s cubic-bezier(0.16, 1, 0.3, 1);
}
.apple-sheet-leave-active {
  transition:
    opacity 0.2s cubic-bezier(0.4, 0, 1, 1),
    transform 0.2s cubic-bezier(0.4, 0, 1, 1);
}
.apple-sheet-enter-from {
  opacity: 0;
  filter: blur(6px);
  transform: translate(-50%, -46%) scale(0.94);
}
.apple-sheet-leave-to {
  opacity: 0;
  transform: translate(-50%, -48%) scale(0.96);
}

/* 前进 / 返回方向性步骤滑移 */
.au-step-forward-enter-active,
.au-step-back-enter-active {
  transition:
    opacity 0.26s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.3s cubic-bezier(0.16, 1, 0.3, 1),
    filter 0.24s cubic-bezier(0.16, 1, 0.3, 1);
}
.au-step-forward-leave-active,
.au-step-back-leave-active {
  transition:
    opacity 0.16s cubic-bezier(0.4, 0, 1, 1),
    transform 0.18s cubic-bezier(0.4, 0, 1, 1);
}
.au-step-forward-enter-from {
  opacity: 0;
  filter: blur(3px);
  transform: translateX(22px);
}
.au-step-forward-leave-to {
  opacity: 0;
  transform: translateX(-16px);
}
.au-step-back-enter-from {
  opacity: 0;
  filter: blur(3px);
  transform: translateX(-22px);
}
.au-step-back-leave-to {
  opacity: 0;
  transform: translateX(16px);
}

/* 骨架屏 <-> 真实节点列表切换 */
.au-list-swap-enter-active {
  transition:
    opacity 0.26s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.28s cubic-bezier(0.16, 1, 0.3, 1);
}
.au-list-swap-leave-active {
  transition: opacity 0.14s ease-in;
}
.au-list-swap-enter-from {
  opacity: 0;
  transform: translateY(8px);
}
.au-list-swap-leave-to {
  opacity: 0;
}

/* 顶部图标 <-> 返回按钮弹性形变 */
.au-icon-morph-enter-active {
  transition:
    opacity 0.22s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.26s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.au-icon-morph-leave-active {
  transition:
    opacity 0.14s ease-in,
    transform 0.14s ease-in;
}
.au-icon-morph-enter-from,
.au-icon-morph-leave-to {
  opacity: 0;
  transform: scale(0.82);
}

/* 标题副文案与主按钮切换 */
.au-fade-slide-enter-active,
.au-btn-morph-enter-active {
  transition:
    opacity 0.2s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}
.au-fade-slide-leave-active,
.au-btn-morph-leave-active {
  transition:
    opacity 0.12s ease-in,
    transform 0.12s ease-in;
}
.au-fade-slide-enter-from,
.au-btn-morph-enter-from {
  opacity: 0;
  transform: translateY(5px);
}
.au-fade-slide-leave-to,
.au-btn-morph-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

@keyframes auSpin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes auPulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.42;
  }
}

@keyframes auRadarRipple {
  0% {
    transform: scale(0.6);
    opacity: 0.9;
  }
  100% {
    transform: scale(2.2);
    opacity: 0;
  }
}

@keyframes auShimmer {
  100% {
    transform: translateX(100%);
  }
}

@keyframes auSkEnter {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes auDotPop {
  0% {
    transform: scale(0);
  }
  100% {
    transform: scale(1);
  }
}

@keyframes auBadgePop {
  0% {
    opacity: 0;
    transform: scale(0.75);
  }
  100% {
    opacity: 1;
    transform: scale(1);
  }
}

@keyframes auBarGrow {
  from {
    transform: scaleX(0);
  }
  to {
    transform: scaleX(1);
  }
}
</style>
