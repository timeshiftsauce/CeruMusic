<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Toaster as Sonner } from 'vue-sonner'
import 'vue-sonner/style.css'
import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
  XIcon
} from 'lucide-vue-next'
import { NOTIFY_TOASTER_ID } from '@renderer/services/sonner'

const isDark = ref(false)
const topInset = ref(0)
const controlsInset = ref(0)

let themeObserver: MutationObserver | null = null
let treeObserver: MutationObserver | null = null
let resizeObserver: ResizeObserver | null = null
let observedTitlebars: Element[] = []

function syncTheme() {
  const attr = document.documentElement.getAttribute('data-theme')
  if (attr === 'dark') {
    isDark.value = true
  } else if (attr === 'light') {
    isDark.value = false
  } else {
    isDark.value = localStorage.getItem('dark-mode') === 'true'
  }
}

function visibleBottom(el: Element) {
  const b = el.getBoundingClientRect()
  return b.width > 0 && b.height > 0 && b.bottom > 0 && b.bottom < window.innerHeight / 2
    ? Math.ceil(b.bottom)
    : 0
}

function measureTitlebars() {
  const isControls = (el: Element) => el.hasAttribute('data-app-titlebar-controls')
  topInset.value = Math.max(
    0,
    ...observedTitlebars.filter((el) => !isControls(el)).map(visibleBottom)
  )
  controlsInset.value = Math.max(0, ...observedTitlebars.filter(isControls).map(visibleBottom))
}

function observeTitlebars() {
  const elements = [
    ...document.querySelectorAll('[data-app-titlebar], [data-app-titlebar-controls]')
  ]
  if (
    elements.length !== observedTitlebars.length ||
    elements.some((el, index) => el !== observedTitlebars[index])
  ) {
    resizeObserver?.disconnect()
    observedTitlebars = elements
    for (const el of elements) {
      resizeObserver?.observe(el)
    }
  }
  measureTitlebars()
}

const toastOffset = computed(() => ({
  // 与右上角通知同一高度：贴着控制按钮行下方
  top: `${(controlsInset.value || topInset.value || 10) + 10}px`
}))

const notifyOffset = computed(() => ({
  // 贴着右上角控制按钮行下方，而不是整个标题栏底部
  top: `${(controlsInset.value || topInset.value || 64) + 10}px`,
  right: '20px'
}))

onMounted(() => {
  syncTheme()
  themeObserver = new MutationObserver(syncTheme)
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'theme-mode']
  })
  window.addEventListener('theme-changed', syncTheme)

  resizeObserver = new ResizeObserver(measureTitlebars)
  treeObserver = new MutationObserver(observeTitlebars)
  treeObserver.observe(document.body, { childList: true, subtree: true })
  window.addEventListener('resize', measureTitlebars)
  observeTitlebars()
})

onBeforeUnmount(() => {
  themeObserver?.disconnect()
  themeObserver = null
  window.removeEventListener('theme-changed', syncTheme)

  resizeObserver?.disconnect()
  resizeObserver = null
  treeObserver?.disconnect()
  treeObserver = null
  window.removeEventListener('resize', measureTitlebars)
})
</script>

<template>
  <!-- 全局 Toast：顶部居中，位于顶部操作栏下方 -->
  <Sonner
    class="ceru-sonner ceru-sonner--toast"
    position="top-center"
    :theme="isDark ? 'dark' : 'light'"
    :visible-toasts="6"
    :gap="8"
    :mobile-offset="toastOffset"
    :toast-options="{
      class: 'ceru-sonner-item ceru-sonner-item--toast'
    }"
  >
    <template #success-icon>
      <CircleCheckIcon class="ceru-sonner-icon ceru-sonner-icon--success" />
    </template>
    <template #info-icon>
      <InfoIcon class="ceru-sonner-icon ceru-sonner-icon--info" />
    </template>
    <template #warning-icon>
      <TriangleAlertIcon class="ceru-sonner-icon ceru-sonner-icon--warning" />
    </template>
    <template #error-icon>
      <OctagonXIcon class="ceru-sonner-icon ceru-sonner-icon--error" />
    </template>
    <template #loading-icon>
      <Loader2Icon class="ceru-sonner-icon ceru-sonner-icon--loading" />
    </template>
    <template #close-icon>
      <XIcon class="ceru-sonner-close-icon" />
    </template>
  </Sonner>

  <!-- 全局通知：右上角（避开顶部操作栏与窗口控制按钮），圆角通知卡片 -->
  <Sonner
    :id="NOTIFY_TOASTER_ID"
    class="ceru-sonner ceru-sonner--notify"
    position="top-right"
    :theme="isDark ? 'dark' : 'light'"
    :visible-toasts="6"
    :gap="10"
    :close-button="true"
    close-button-position="top-right"
    :offset="notifyOffset"
    :mobile-offset="notifyOffset"
    :toast-options="{
      class: 'ceru-sonner-item ceru-sonner-item--notify'
    }"
  >
    <template #success-icon>
      <CircleCheckIcon class="ceru-sonner-icon ceru-sonner-icon--success" />
    </template>
    <template #info-icon>
      <InfoIcon class="ceru-sonner-icon ceru-sonner-icon--info" />
    </template>
    <template #warning-icon>
      <TriangleAlertIcon class="ceru-sonner-icon ceru-sonner-icon--warning" />
    </template>
    <template #error-icon>
      <OctagonXIcon class="ceru-sonner-icon ceru-sonner-icon--error" />
    </template>
    <template #loading-icon>
      <Loader2Icon class="ceru-sonner-icon ceru-sonner-icon--loading" />
    </template>
    <template #close-icon>
      <XIcon class="ceru-sonner-close-icon" />
    </template>
  </Sonner>
</template>

<style>
/* 简约 sonner：默认白卡片，只调整位置、图标与关闭按钮 */
[data-sonner-toaster].ceru-sonner {
  -webkit-app-region: no-drag;
  --normal-bg: var(--td-bg-color-container, #ffffff);
  --normal-text: var(--td-text-color-primary, #18181b);
  --normal-border: var(--td-component-stroke, rgba(24, 24, 27, 0.08));
  --border-radius: 14px;
}

[data-sonner-toaster].ceru-sonner--notify {
  --width: 340px;
}

[data-sonner-toast].ceru-sonner-item {
  -webkit-app-region: no-drag;
  border-radius: 14px !important;
  align-items: center !important;
  gap: 10px !important;
  font-size: 13px !important;
}

/* 顶部居中 toast：宽度随文本变化并保持居中 */
[data-sonner-toaster].ceru-sonner--toast {
  --width: min(460px, calc(100vw - 48px));
}

[data-sonner-toast].ceru-sonner-item--toast {
  width: fit-content !important;
  min-width: 0;
  max-width: var(--width);
  left: 0 !important;
  right: 0 !important;
  margin-inline: auto;
}

[data-sonner-toast].ceru-sonner-item:has([data-close-button]) {
  padding-right: 40px !important;
}

[data-sonner-toast].ceru-sonner-item [data-title] {
  font-weight: 500;
}

/* 通知：标题略粗略深，详情略浅 */
[data-sonner-toast].ceru-sonner-item--notify [data-title] {
  font-weight: 600;
  color: var(--td-text-color-primary, #111113);
}

[data-sonner-toast].ceru-sonner-item--notify [data-description] {
  color: var(--td-text-color-placeholder, #8a8a93) !important;
}

[data-sonner-toast].ceru-sonner-item [data-description] {
  color: var(--td-text-color-secondary, #71717a) !important;
  font-size: 12px;
  white-space: pre-line;
}

/* 图标：无底框，按类型着色 */
[data-sonner-toast].ceru-sonner-item [data-icon] {
  margin: 0 !important;
  align-self: center;
}

.ceru-sonner-icon {
  width: 16px;
  height: 16px;
}

.ceru-sonner-icon--success {
  color: var(--td-success-color, #00a870);
}
.ceru-sonner-icon--info {
  color: var(--td-brand-color, #0052d9);
}
.ceru-sonner-icon--warning {
  color: var(--td-warning-color, #ed7b2f);
}
.ceru-sonner-icon--error {
  color: var(--td-error-color, #e34d59);
}
.ceru-sonner-icon--loading {
  color: var(--td-brand-color, #0052d9);
  animation: ceru-sonner-spin 0.9s linear infinite;
}

@keyframes ceru-sonner-spin {
  to {
    transform: rotate(360deg);
  }
}

/* 关闭按钮：右侧垂直居中 */
[data-sonner-toast].ceru-sonner-item [data-close-button] {
  left: auto !important;
  right: 10px !important;
  top: 50% !important;
  transform: translateY(-50%) !important;
  width: 22px !important;
  height: 22px !important;
  border: none !important;
  border-radius: 6px !important;
  background: transparent !important;
  color: var(--td-text-color-placeholder, #a1a1aa) !important;
}

[data-sonner-toast].ceru-sonner-item [data-close-button]:hover {
  background: rgba(127, 127, 127, 0.12) !important;
  color: var(--normal-text) !important;
}

.ceru-sonner-close-icon {
  width: 13px;
  height: 13px;
}
</style>
