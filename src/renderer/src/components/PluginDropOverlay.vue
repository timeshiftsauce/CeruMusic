<template>
  <!-- 拖拽安装插件全局浮层：挂载到 body 确保全窗口居中，严格过滤内部 DOM 拖拽，并在悬停阶段实时给出格式诊断 -->
  <Teleport to="body">
    <Transition name="ceru-pdo">
      <div
        v-if="visible"
        class="ceru-pdo-backdrop"
        :class="[`is-${visualTone}`, { 'is-interactive': phase === 'rejected' }]"
        role="status"
        aria-live="polite"
        @click="phase === 'rejected' && dismissAll()"
      >
        <div
          :key="shakeKey"
          class="ceru-pdo-card"
          :class="[
            `tone-${visualTone}`,
            {
              'is-Floating': phase === 'hover' && (hoverInfo.status === 'ready' || hoverInfo.status === 'mixed'),
              'is-shaking': shouldShake
            }
          ]"
          @click.stop="phase === 'rejected' && dismissAll()"
        >
          <!-- 顶部环境柔光层 -->
          <div class="ceru-pdo-glow" aria-hidden="true" />

          <!-- 仅在拒绝反馈态显示的右上角快捷关闭按钮 -->
          <button
            v-if="phase === 'rejected'"
            type="button"
            class="ceru-pdo-close"
            aria-label="关闭提示"
            @click.stop="dismissAll()"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>

          <!-- 内嵌虚线落点轨道 -->
          <div class="ceru-pdo-well">
            <!-- 顶部状态胶囊 -->
            <Transition name="ceru-pdo-swap" mode="out-in">
              <div :key="activeBadge" class="ceru-pdo-pill">
                <span class="ceru-pdo-pill-dot" />
                <span>{{ activeBadge }}</span>
              </div>
            </Transition>

            <!-- 核心分层玻璃图标勋章 -->
            <div class="ceru-pdo-medallion" aria-hidden="true">
              <div class="ceru-pdo-medallion-ring" />
              <div class="ceru-pdo-medallion-core">
                <!-- 解析处理中 -->
                <svg
                  v-if="phase === 'processing'"
                  class="ceru-pdo-svg is-spin"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                >
                  <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                </svg>

                <!-- 压缩包提示 -->
                <svg
                  v-else-if="activeNonJsCategory === 'archive' && visualTone === 'warning'"
                  class="ceru-pdo-svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.85"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <rect x="3" y="4" width="18" height="4" rx="1.5" />
                  <path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8" />
                  <path d="M10 12h4M12 8v8" />
                </svg>

                <!-- 音频文件提示 -->
                <svg
                  v-else-if="activeNonJsCategory === 'audio' && visualTone === 'warning'"
                  class="ceru-pdo-svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.85"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M9 18V5l12-2v13" />
                  <circle cx="6" cy="18" r="3" />
                  <circle cx="18" cy="16" r="3" />
                </svg>

                <!-- 图片文件提示 -->
                <svg
                  v-else-if="activeNonJsCategory === 'image' && visualTone === 'warning'"
                  class="ceru-pdo-svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.85"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <rect x="3" y="3" width="18" height="18" rx="3" />
                  <circle cx="8.5" cy="8.5" r="1.5" />
                  <path d="m21 15-5-5L5 21" />
                </svg>

                <!-- 文件夹提示 -->
                <svg
                  v-else-if="activeNonJsCategory === 'folder' && visualTone === 'warning'"
                  class="ceru-pdo-svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.85"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" />
                  <path d="M12 11v5M12 8.5h.01" />
                </svg>

                <!-- 通用不支持格式警示 -->
                <svg
                  v-else-if="visualTone === 'warning'"
                  class="ceru-pdo-svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.85"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
                  <polyline points="14 2 14 8 20 8" />
                  <line x1="12" y1="12" x2="12" y2="15.5" />
                  <circle cx="12" cy="18" r="0.6" fill="currentColor" />
                </svg>

                <!-- 混合拖入智能筛选 -->
                <svg
                  v-else-if="visualTone === 'mixed'"
                  class="ceru-pdo-svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.85"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
                </svg>

                <!-- 标准 .js 插件就绪态 -->
                <svg
                  v-else
                  class="ceru-pdo-svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.85"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
                  <polyline points="14 2 14 8 20 8" />
                  <path d="m10 13-2 2 2 2" />
                  <path d="m14 17 2-2-2-2" />
                </svg>
              </div>

              <!-- 右下角角标 -->
              <div class="ceru-pdo-corner-badge">
                <span v-if="visualTone === 'brand'">JS</span>
                <span v-else-if="visualTone === 'mixed'">{{ hoverInfo.jsCandidateCount }}</span>
                <span v-else>!</span>
              </div>
            </div>

            <!-- 主副标题切换区 -->
            <Transition name="ceru-pdo-swap" mode="out-in">
              <div :key="`${phase}-${activeTitle}`" class="ceru-pdo-copy">
                <h3 class="ceru-pdo-title">{{ activeTitle }}</h3>
                <p class="ceru-pdo-subtitle">{{ activeSubtitle }}</p>
              </div>
            </Transition>

            <!-- 底部安全/交互说明栏 -->
            <div class="ceru-pdo-footer">
              <template v-if="phase === 'rejected'">
                <button type="button" class="ceru-pdo-dismiss-btn" @click.stop="dismissAll()">
                  知道了
                </button>
              </template>
              <template v-else-if="visualTone === 'warning'">
                <span class="ceru-pdo-ext-chip is-muted">仅限 .js</span>
                <span class="ceru-pdo-foot-text">移出窗口即可取消拖入</span>
              </template>
              <template v-else>
                <span class="ceru-pdo-ext-chip">.js</span>
                <span class="ceru-pdo-foot-text">松手后将弹窗校验插件信息，不会静默运行</span>
              </template>
            </div>
          </div>

          <!-- 拒绝反馈态底部倒计时进度条 -->
          <div v-if="phase === 'rejected'" class="ceru-pdo-timer-track" aria-hidden="true">
            <div :key="shakeKey" class="ceru-pdo-timer-bar" />
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { desktopBridge } from '@renderer/services/desktopBridge'
import { MessagePlugin } from '@renderer/plugin/notifications'
import {
  classifyDroppedFiles,
  classifyHoverDragItems,
  isExternalOsFileDrag,
  type DroppedFileEntry,
  type HoverDragClassification,
  type NonJsFileCategory
} from '@renderer/utils/pluginDropClassifier'

type OverlayPhase = 'idle' | 'hover' | 'processing' | 'rejected'

const phase = ref<OverlayPhase>('idle')
const hoverInfo = ref<HoverDragClassification>(classifyHoverDragItems(null))
const feedbackBadge = ref('')
const feedbackTitle = ref('')
const feedbackSubtitle = ref('')
const feedbackCategory = ref<NonJsFileCategory | undefined>(undefined)
const shakeKey = ref(0)

// 追踪软件内部发起的 DOM 拖拽（如社区图片、歌曲封面、文本选区、列表项排序），彻底杜绝内部拖动误触蒙层
let internalDragSession = false
let queueing = false
let hoverWatchdogTimer: ReturnType<typeof setTimeout> | null = null
let rejectDismissTimer: ReturnType<typeof setTimeout> | null = null

const visible = computed(() => phase.value !== 'idle')

const visualTone = computed<'brand' | 'mixed' | 'warning'>(() => {
  if (phase.value === 'rejected') return 'warning'
  if (phase.value === 'processing') return 'brand'
  if (hoverInfo.value.status === 'invalid') return 'warning'
  if (hoverInfo.value.status === 'mixed') return 'mixed'
  return 'brand'
})

const shouldShake = computed(
  () => phase.value === 'rejected' || (phase.value === 'hover' && hoverInfo.value.status === 'invalid')
)

const activeNonJsCategory = computed<NonJsFileCategory | undefined>(() =>
  phase.value === 'rejected' ? feedbackCategory.value : hoverInfo.value.primaryNonJsCategory
)

const activeBadge = computed(() =>
  phase.value === 'processing' || phase.value === 'rejected'
    ? feedbackBadge.value
    : hoverInfo.value.badge
)

const activeTitle = computed(() =>
  phase.value === 'processing' || phase.value === 'rejected'
    ? feedbackTitle.value
    : hoverInfo.value.title
)

const activeSubtitle = computed(() =>
  phase.value === 'processing' || phase.value === 'rejected'
    ? feedbackSubtitle.value
    : hoverInfo.value.subtitle
)

function clearHoverWatchdog() {
  if (hoverWatchdogTimer !== null) {
    clearTimeout(hoverWatchdogTimer)
    hoverWatchdogTimer = null
  }
}

function clearRejectTimer() {
  if (rejectDismissTimer !== null) {
    clearTimeout(rejectDismissTimer)
    rejectDismissTimer = null
  }
}

function armHoverWatchdog() {
  clearHoverWatchdog()
  // Chromium 在外部文件悬停期间会高频持续派发 dragover；超时兜底可避免跨 iframe / Shadow DOM 时 dragleave 漏触发导致蒙层卡住
  hoverWatchdogTimer = setTimeout(() => {
    if (phase.value === 'hover') {
      phase.value = 'idle'
    }
  }, 220)
}

function dismissAll() {
  clearHoverWatchdog()
  clearRejectTimer()
  phase.value = 'idle'
}

function isLocalOptOutTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest('[data-allow-file-drop], input[type="file"]'))
  )
}

function onInternalDragStart() {
  internalDragSession = true
  if (phase.value === 'hover') {
    dismissAll()
  }
}

function onInternalDragEnd() {
  internalDragSession = false
  if (phase.value === 'hover') {
    dismissAll()
  }
}

function onPointerDown() {
  // 用户重新在窗口内点击时，确保任何遗留的内部拖拽标记被归零
  internalDragSession = false
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape' && phase.value !== 'idle') {
    dismissAll()
  }
}

function onWindowBlur() {
  internalDragSession = false
  if (phase.value === 'hover') {
    dismissAll()
  }
}

function syncHoverClassification(event: DragEvent) {
  const next = classifyHoverDragItems(event.dataTransfer?.items)
  const prevStatus = hoverInfo.value.status
  hoverInfo.value = next
  if (phase.value !== 'hover' || (prevStatus !== 'invalid' && next.status === 'invalid')) {
    if (next.status === 'invalid') shakeKey.value += 1
  }
  clearRejectTimer()
  phase.value = 'hover'
  armHoverWatchdog()
}

function onDragEnter(event: DragEvent) {
  if (event.defaultPrevented || isLocalOptOutTarget(event.target)) return
  if (!isExternalOsFileDrag(event.dataTransfer, internalDragSession)) return
  event.preventDefault()
  syncHoverClassification(event)
}

function onDragOver(event: DragEvent) {
  if (event.defaultPrevented || isLocalOptOutTarget(event.target)) return
  if (!isExternalOsFileDrag(event.dataTransfer, internalDragSession)) return
  // 阻止 Chromium 默认行为：防止松手后主窗口直接导航至本地 file:// 地址
  event.preventDefault()
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = 'copy'
  }
  if (phase.value !== 'hover') {
    syncHoverClassification(event)
  } else {
    armHoverWatchdog()
  }
}

function onDragLeave(event: DragEvent) {
  if (phase.value !== 'hover') return
  const outOfViewport =
    !event.relatedTarget &&
    (event.clientX <= 0 ||
      event.clientY <= 0 ||
      event.clientX >= window.innerWidth ||
      event.clientY >= window.innerHeight)
  if (outOfViewport) {
    dismissAll()
  }
}

function pathOf(file: File): string {
  return desktopBridge.api.plugins.getPathForFile(file)
}

function showRejectedCard(
  badge: string,
  title: string,
  subtitle: string,
  category?: NonJsFileCategory
) {
  clearHoverWatchdog()
  clearRejectTimer()
  feedbackBadge.value = badge
  feedbackTitle.value = title
  feedbackSubtitle.value = subtitle
  feedbackCategory.value = category
  shakeKey.value += 1
  phase.value = 'rejected'
  rejectDismissTimer = setTimeout(() => {
    if (phase.value === 'rejected') {
      phase.value = 'idle'
    }
  }, 2600)
}

async function onDrop(event: DragEvent) {
  const wasInternal = internalDragSession
  internalDragSession = false

  if (event.defaultPrevented || isLocalOptOutTarget(event.target)) return
  if (!isExternalOsFileDrag(event.dataTransfer, wasInternal)) {
    if (phase.value === 'hover') dismissAll()
    return
  }

  event.preventDefault()
  clearHoverWatchdog()
  clearRejectTimer()

  if (queueing) return

  const rawFiles = Array.from(event.dataTransfer?.files ?? [])
  const rawItems = Array.from(event.dataTransfer?.items ?? []).filter((item) => item.kind === 'file')

  const entries: DroppedFileEntry[] = rawFiles.map((file, idx) => {
    let isDirectory = false
    try {
      const webkitEntry = (rawItems[idx] as DataTransferItem | undefined)?.webkitGetAsEntry?.()
      if (webkitEntry?.isDirectory) isDirectory = true
    } catch {
      isDirectory = false
    }
    return {
      name: file.name,
      type: file.type,
      size: file.size,
      isDirectory
    }
  })

  if (!entries.length) {
    dismissAll()
    return
  }

  const verdict = classifyDroppedFiles(entries)

  if (!verdict.accepted) {
    showRejectedCard(verdict.badge, verdict.title, verdict.subtitle, verdict.category)
    return
  }

  const pluginFiles = rawFiles.filter((_, idx) => !entries[idx]?.isDirectory && /\.js$/i.test(entries[idx]?.name ?? ''))

  feedbackBadge.value = verdict.badge
  feedbackTitle.value = verdict.title
  feedbackSubtitle.value = verdict.subtitle
  phase.value = 'processing'

  if (verdict.ignoredCount > 0) {
    void MessagePlugin.info(`已自动跳过 ${verdict.ignoredCount} 个非 .js 文件`)
  }

  queueing = true
  try {
    let pathFailed = false
    for (const file of pluginFiles) {
      const filePath = pathOf(file)
      if (!filePath) {
        pathFailed = true
        continue
      }
      try {
        await desktopBridge.api.plugins.queueExternalFile(filePath)
      } catch (error: any) {
        void MessagePlugin.error(error?.message || `无法添加 ${file.name}`)
      }
    }
    if (pathFailed) {
      showRejectedCard(
        '无法读取文件路径',
        '当前系统环境未返回本地路径',
        '请前往「设置 → 插件管理 → 添加插件」手动选择该 .js 文件',
        'other'
      )
      return
    }
    // 短暂保留解析过渡帧，随后丝滑退场并交接给插件安装确认弹窗
    await new Promise((resolve) => setTimeout(resolve, 180))
    if (phase.value === 'processing') {
      dismissAll()
    }
  } finally {
    queueing = false
  }
}

onMounted(() => {
  window.addEventListener('dragstart', onInternalDragStart, true)
  window.addEventListener('dragend', onInternalDragEnd, true)
  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('dragenter', onDragEnter)
  window.addEventListener('dragover', onDragOver)
  window.addEventListener('dragleave', onDragLeave)
  window.addEventListener('drop', onDrop)
  window.addEventListener('blur', onWindowBlur)
})

onBeforeUnmount(() => {
  clearHoverWatchdog()
  clearRejectTimer()
  window.removeEventListener('dragstart', onInternalDragStart, true)
  window.removeEventListener('dragend', onInternalDragEnd, true)
  window.removeEventListener('pointerdown', onPointerDown, true)
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('dragenter', onDragEnter)
  window.removeEventListener('dragover', onDragOver)
  window.removeEventListener('dragleave', onDragLeave)
  window.removeEventListener('drop', onDrop)
  window.removeEventListener('blur', onWindowBlur)
})
</script>

<style lang="scss">
.ceru-pdo-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 28px;
  pointer-events: none;
  background: radial-gradient(circle at 50% 44%, rgba(15, 23, 42, 0.24), rgba(8, 12, 22, 0.5));
  backdrop-filter: blur(10px) saturate(135%);
  -webkit-backdrop-filter: blur(10px) saturate(135%);

  &.is-interactive {
    pointer-events: auto;
    cursor: pointer;
  }
}

.ceru-pdo-card {
  --pdo-accent: #007aff;
  --pdo-accent-2: #10b981;
  --pdo-accent-soft: rgba(0, 122, 255, 0.12);
  --pdo-border-dash: rgba(0, 122, 255, 0.34);
  --pdo-surface: rgba(255, 255, 255, 0.88);
  --pdo-surface-border: rgba(255, 255, 255, 0.72);
  --pdo-well-bg: rgba(248, 250, 252, 0.66);
  --pdo-text-primary: #111827;
  --pdo-text-secondary: #525866;
  --pdo-pill-bg: rgba(0, 122, 255, 0.1);
  --pdo-pill-text: #0062cc;

  position: relative;
  width: min(416px, calc(100vw - 44px));
  padding: 12px;
  border-radius: 26px;
  background: var(--pdo-surface);
  border: 1px solid var(--pdo-surface-border);
  box-shadow:
    0 28px 68px -12px rgba(15, 23, 42, 0.28),
    0 8px 24px -6px rgba(15, 23, 42, 0.12),
    inset 0 1px 0 rgba(255, 255, 255, 0.7);
  overflow: hidden;
  cursor: default;
  transition:
    border-color 0.25s ease,
    box-shadow 0.25s ease,
    transform 0.25s cubic-bezier(0.22, 1, 0.36, 1);

  &.tone-mixed {
    --pdo-accent: #6366f1;
    --pdo-accent-2: #f59e0b;
    --pdo-accent-soft: rgba(99, 102, 241, 0.13);
    --pdo-border-dash: rgba(99, 102, 241, 0.36);
    --pdo-pill-bg: rgba(99, 102, 241, 0.12);
    --pdo-pill-text: #4f46e5;
  }

  &.tone-warning {
    --pdo-accent: #f59e0b;
    --pdo-accent-2: #ef4444;
    --pdo-accent-soft: rgba(245, 158, 11, 0.14);
    --pdo-border-dash: rgba(245, 158, 11, 0.42);
    --pdo-pill-bg: rgba(245, 158, 11, 0.14);
    --pdo-pill-text: #b45309;
  }

  &.is-shaking {
    animation: ceruPdoShake 0.42s cubic-bezier(0.36, 0.07, 0.19, 0.97) both;
  }
}

:root[theme-mode='dark'] .ceru-pdo-card {
  --pdo-surface: rgba(24, 26, 33, 0.88);
  --pdo-surface-border: rgba(255, 255, 255, 0.12);
  --pdo-well-bg: rgba(16, 18, 24, 0.56);
  --pdo-text-primary: #f3f4f6;
  --pdo-text-secondary: #9ca3af;
  --pdo-pill-bg: rgba(56, 189, 248, 0.14);
  --pdo-pill-text: #60a5fa;
  --pdo-border-dash: rgba(96, 165, 250, 0.34);

  box-shadow:
    0 32px 76px -12px rgba(0, 0, 0, 0.62),
    0 12px 28px -6px rgba(0, 0, 0, 0.4),
    inset 0 1px 0 rgba(255, 255, 255, 0.1);

  &.tone-mixed {
    --pdo-pill-bg: rgba(129, 140, 248, 0.16);
    --pdo-pill-text: #a5b4fc;
    --pdo-border-dash: rgba(129, 140, 248, 0.36);
  }

  &.tone-warning {
    --pdo-pill-bg: rgba(251, 191, 36, 0.16);
    --pdo-pill-text: #fbbf24;
    --pdo-border-dash: rgba(251, 191, 36, 0.38);
  }
}

.ceru-pdo-glow {
  position: absolute;
  top: -72px;
  left: 50%;
  transform: translateX(-50%);
  width: 280px;
  height: 160px;
  border-radius: 999px;
  background: radial-gradient(circle, var(--pdo-accent), var(--pdo-accent-2) 62%, transparent 78%);
  opacity: 0.2;
  filter: blur(26px);
  pointer-events: none;
  transition: background 0.3s ease;
}

.ceru-pdo-close {
  position: absolute;
  top: 22px;
  right: 22px;
  z-index: 3;
  width: 28px;
  height: 28px;
  border-radius: 999px;
  border: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(128, 128, 138, 0.12);
  color: var(--pdo-text-secondary);
  cursor: pointer;
  transition:
    background 0.16s ease,
    color 0.16s ease,
    transform 0.16s ease;

  svg {
    width: 14px;
    height: 14px;
  }

  &:hover {
    background: rgba(128, 128, 138, 0.22);
    color: var(--pdo-text-primary);
    transform: scale(1.05);
  }
}

.ceru-pdo-well {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 26px 26px 20px;
  border-radius: 18px;
  background: var(--pdo-well-bg);
  border: 1.5px dashed var(--pdo-border-dash);
  transition: border-color 0.25s ease;
}

.ceru-pdo-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 11px;
  border-radius: 999px;
  background: var(--pdo-pill-bg);
  color: var(--pdo-pill-text);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.ceru-pdo-pill-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: currentColor;
  box-shadow: 0 0 8px currentColor;
}

.ceru-pdo-medallion {
  position: relative;
  margin: 20px 0 16px;
  width: 68px;
  height: 68px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.ceru-pdo-card.is-Floating .ceru-pdo-medallion {
  animation: ceruPdoFloat 2.4s ease-in-out infinite;
}

.ceru-pdo-medallion-ring {
  position: absolute;
  inset: -6px;
  border-radius: 24px;
  background: linear-gradient(135deg, var(--pdo-accent), var(--pdo-accent-2));
  opacity: 0.14;
  transition: opacity 0.25s ease;
}

.ceru-pdo-medallion-core {
  position: relative;
  width: 68px;
  height: 68px;
  border-radius: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(145deg, var(--pdo-accent-soft), rgba(255, 255, 255, 0.06));
  border: 1px solid rgba(128, 128, 138, 0.18);
  box-shadow:
    0 10px 24px -6px rgba(0, 0, 0, 0.14),
    inset 0 1px 0 rgba(255, 255, 255, 0.35);
  color: var(--pdo-accent);
  transition: color 0.25s ease;
}

.ceru-pdo-svg {
  width: 31px;
  height: 31px;

  &.is-spin {
    animation: ceruPdoSpin 0.85s linear infinite;
  }
}

.ceru-pdo-corner-badge {
  position: absolute;
  right: -5px;
  bottom: -4px;
  min-width: 22px;
  height: 20px;
  padding: 0 5px;
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, var(--pdo-accent), var(--pdo-accent-2));
  color: #ffffff;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.02em;
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.22);
}

.ceru-pdo-copy {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  max-width: 328px;
}

.ceru-pdo-title {
  margin: 0;
  font-size: 17.5px;
  font-weight: 650;
  line-height: 1.35;
  letter-spacing: -0.01em;
  color: var(--pdo-text-primary);
}

.ceru-pdo-subtitle {
  margin: 0;
  font-size: 13px;
  line-height: 1.55;
  color: var(--pdo-text-secondary);
}

.ceru-pdo-footer {
  margin-top: 18px;
  padding-top: 13px;
  width: 100%;
  border-top: 1px solid rgba(128, 128, 138, 0.13);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.ceru-pdo-ext-chip {
  padding: 2px 7px;
  border-radius: 6px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  font-weight: 600;
  background: var(--pdo-pill-bg);
  color: var(--pdo-pill-text);

  &.is-muted {
    font-family: inherit;
  }
}

.ceru-pdo-foot-text {
  font-size: 12px;
  color: var(--pdo-text-secondary);
}

.ceru-pdo-dismiss-btn {
  height: 30px;
  padding: 0 18px;
  border-radius: 999px;
  border: 1px solid rgba(128, 128, 138, 0.22);
  background: rgba(128, 128, 138, 0.1);
  color: var(--pdo-text-primary);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background 0.16s ease,
    transform 0.16s ease;

  &:hover {
    background: rgba(128, 128, 138, 0.18);
    transform: translateY(-1px);
  }
}

.ceru-pdo-timer-track {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 3px;
  background: rgba(128, 128, 138, 0.12);
  overflow: hidden;
}

.ceru-pdo-timer-bar {
  height: 100%;
  width: 100%;
  transform-origin: left center;
  background: linear-gradient(90deg, var(--pdo-accent), var(--pdo-accent-2));
  animation: ceruPdoCountdown 2.6s linear forwards;
}

/* 蒙层与卡片进退场过渡 */
.ceru-pdo-enter-active {
  transition: opacity 0.24s cubic-bezier(0.16, 1, 0.3, 1);

  .ceru-pdo-card {
    transition:
      opacity 0.26s cubic-bezier(0.16, 1, 0.3, 1),
      transform 0.28s cubic-bezier(0.16, 1, 0.3, 1);
  }
}

.ceru-pdo-leave-active {
  transition: opacity 0.18s cubic-bezier(0.4, 0, 1, 1);

  .ceru-pdo-card {
    transition:
      opacity 0.17s cubic-bezier(0.4, 0, 1, 1),
      transform 0.18s cubic-bezier(0.4, 0, 1, 1);
  }
}

.ceru-pdo-enter-from,
.ceru-pdo-leave-to {
  opacity: 0;

  .ceru-pdo-card {
    opacity: 0;
    transform: translateY(10px) scale(0.95);
  }
}

/* 内部文案状态切换微过渡 */
.ceru-pdo-swap-enter-active,
.ceru-pdo-swap-leave-active {
  transition:
    opacity 0.14s ease,
    transform 0.16s cubic-bezier(0.22, 1, 0.36, 1);
}

.ceru-pdo-swap-enter-from {
  opacity: 0;
  transform: translateY(4px);
}

.ceru-pdo-swap-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

@keyframes ceruPdoFloat {
  0%,
  100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-4px);
  }
}

@keyframes ceruPdoSpin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes ceruPdoShake {
  0%,
  100% {
    transform: translateX(0);
  }
  20% {
    transform: translateX(-6px);
  }
  40% {
    transform: translateX(5px);
  }
  60% {
    transform: translateX(-4px);
  }
  80% {
    transform: translateX(2.5px);
  }
}

@keyframes ceruPdoCountdown {
  from {
    transform: scaleX(1);
  }
  to {
    transform: scaleX(0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .ceru-pdo-card.is-Floating .ceru-pdo-medallion,
  .ceru-pdo-card.is-shaking {
    animation: none;
  }
}
</style>
