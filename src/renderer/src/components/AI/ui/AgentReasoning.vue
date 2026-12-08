<script setup lang="ts">
/**
 * 思考过程折叠块 —— 交互语义对齐 shadcn-vue AI Elements `<Reasoning>`
 * （https://shadcn-vue.com/docs/ai-elements/reasoning）：
 *  - 流式思考时自动展开，结束 1s 后自动收起，让正文不被长思考挤到下面
 *  - 用户一旦手动展开/收起，就不再被自动行为打断
 *  - 触发器：思考中（流光文字 + 实时秒数）→ 已思考 N 秒
 * 视觉沿用本目录 Apple 风 token（与工具调用胶囊 `.ap-trace-pill` 同款），
 * 项目未引入 Tailwind，故不直接拷贝官方组件源码。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { Brain, ChevronRight } from 'lucide-vue-next'
import ShExpand from './ShExpand.vue'

const props = defineProps<{
  text: string
  streaming: boolean
  startedAt?: number
  endedAt?: number
}>()

const AUTO_CLOSE_DELAY_MS = 1000
const FOLLOW_THRESHOLD_PX = 24

// 历史消息默认收起；正在流式的块挂载即展开
const open = ref(props.streaming)
const userToggled = ref(false)
const now = ref(Date.now())
const scrollRef = ref<HTMLElement | null>(null)
let autoCloseTimer: number | null = null
let tickTimer: number | null = null
let followTail = true

function clearAutoClose(): void {
  if (autoCloseTimer !== null) {
    window.clearTimeout(autoCloseTimer)
    autoCloseTimer = null
  }
}

function startTicker(): void {
  if (tickTimer !== null) return
  now.value = Date.now()
  tickTimer = window.setInterval(() => (now.value = Date.now()), 250)
}

function stopTicker(): void {
  if (tickTimer !== null) {
    window.clearInterval(tickTimer)
    tickTimer = null
  }
}

watch(
  () => props.streaming,
  (streaming) => {
    clearAutoClose()
    if (streaming) {
      startTicker()
      if (!userToggled.value) open.value = true
      followTail = true
      return
    }
    stopTicker()
    if (!userToggled.value && open.value) {
      autoCloseTimer = window.setTimeout(() => {
        if (!userToggled.value) open.value = false
      }, AUTO_CLOSE_DELAY_MS)
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  clearAutoClose()
  stopTicker()
})

function toggle(): void {
  userToggled.value = true
  clearAutoClose()
  open.value = !open.value
}

const elapsedSeconds = computed(() => {
  if (!props.startedAt) return 0
  const end = props.streaming ? now.value : props.endedAt || props.startedAt
  return Math.max(0, Math.round((end - props.startedAt) / 1000))
})

const doneLabel = computed(() =>
  elapsedSeconds.value >= 1 ? `已思考 ${elapsedSeconds.value} 秒` : '思考了片刻'
)

const html = computed(() => {
  const raw = String(marked.parse(props.text || '', { async: false, breaks: true, gfm: true }))
  return DOMPurify.sanitize(raw)
})

function onScroll(): void {
  const el = scrollRef.value
  if (!el) return
  followTail = el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_THRESHOLD_PX
}

// 流式时跟随到底部；用户往上翻就不抢滚动
watch(html, () => {
  if (!props.streaming || !followTail) return
  void nextTick(() => {
    const el = scrollRef.value
    if (el) el.scrollTop = el.scrollHeight
  })
})
</script>

<template>
  <div class="ap-reasoning" :class="{ 'is-streaming': streaming, 'is-open': open }">
    <button
      type="button"
      class="ap-reasoning-trigger"
      :aria-expanded="open"
      :title="open ? '收起思考过程' : '查看思考过程'"
      @click="toggle"
    >
      <Brain :size="12.5" class="brain" />
      <Transition name="ap-reason-label" mode="out-in">
        <span v-if="streaming" key="live" class="label">
          <span class="shimmer">思考中</span>
          <span v-if="elapsedSeconds >= 1" class="secs">{{ elapsedSeconds }} 秒</span>
        </span>
        <span v-else key="done" class="label">{{ doneLabel }}</span>
      </Transition>
      <ChevronRight :size="12" class="chev" />
    </button>

    <ShExpand :open="open">
      <div
        ref="scrollRef"
        class="ap-reasoning-body"
        :class="{ live: streaming }"
        @scroll.passive="onScroll"
      >
        <div class="ap-reasoning-prose" v-html="html"></div>
      </div>
    </ShExpand>
  </div>
</template>

<style scoped lang="scss">
.ap-reasoning {
  width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.ap-reasoning-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  width: fit-content;
  padding: 4.5px 9px 4.5px 8px;
  border-radius: 999px;
  border: 0;
  background: var(--ap-fill-soft);
  box-shadow: inset 0 0 0 0.5px var(--ap-hairline-soft);
  color: var(--ap-text-2);
  font-family: var(--ap-font);
  font-size: 11.8px;
  line-height: 1.3;
  cursor: pointer;
  user-select: none;
  outline: none;
  transition:
    background-color 0.16s ease,
    color 0.16s ease,
    box-shadow 0.16s ease,
    transform 0.15s cubic-bezier(0.16, 1, 0.3, 1);

  &:hover {
    background: var(--ap-fill);
    color: var(--ap-text);
  }

  &:active {
    transform: scale(0.97);
  }

  &:focus-visible {
    box-shadow:
      inset 0 0 0 1px var(--ap-accent),
      0 0 0 3px var(--ap-ring);
  }

  .brain {
    flex-shrink: 0;
    color: var(--ap-text-3);
    transition: color 0.2s ease;
  }

  .label {
    display: inline-flex;
    align-items: baseline;
    gap: 5px;
    min-width: 0;
    white-space: nowrap;
  }

  .secs {
    color: var(--ap-text-3);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }

  .chev {
    flex-shrink: 0;
    color: var(--ap-text-3);
    transition: transform 0.22s cubic-bezier(0.32, 0.72, 0, 1);
  }
}

.ap-reasoning.is-open .ap-reasoning-trigger .chev {
  transform: rotate(90deg);
}

.ap-reasoning.is-streaming .ap-reasoning-trigger {
  color: var(--ap-accent);
  background: var(--ap-accent-soft);

  .brain {
    color: var(--ap-accent);
    animation: apReasonBreath 1.6s ease-in-out infinite;
  }
}

// 流光文字：思考中
.shimmer {
  background: linear-gradient(
    100deg,
    color-mix(in srgb, var(--ap-accent) 45%, transparent) 20%,
    var(--ap-accent) 50%,
    color-mix(in srgb, var(--ap-accent) 45%, transparent) 80%
  );
  background-size: 220% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: apReasonShimmer 1.8s linear infinite;
}

.ap-reasoning-body {
  margin-top: 6px;
  margin-left: 13px;
  padding: 2px 4px 2px 12px;
  border-left: 1.5px solid var(--ap-hairline);
  max-height: 320px;
  overflow-y: auto;
  scrollbar-width: auto;
  scrollbar-color: auto;
  transition: border-color 0.3s ease;

  // 流式时只露出最近几行，顶部渐隐，像在「偷看」小酱的思路
  &.live {
    max-height: 132px;
    border-left-color: color-mix(in srgb, var(--ap-accent) 40%, transparent);
    -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 28px);
    mask-image: linear-gradient(to bottom, transparent 0, #000 28px);
  }

  &::-webkit-scrollbar {
    width: 10px;
    background: transparent;
  }
  &::-webkit-scrollbar-track {
    margin-block: 4px;
    background: transparent;
  }
  &::-webkit-scrollbar-button {
    display: none;
  }
  &::-webkit-scrollbar-thumb {
    border: 3px solid transparent;
    border-radius: 999px;
    background: var(--ap-scrollbar-thumb, rgba(91, 91, 91, 0.28));
    background-clip: padding-box;
  }
  &::-webkit-scrollbar-thumb:hover {
    background-color: var(--ap-scrollbar-thumb-hover, rgba(91, 91, 91, 0.46));
  }
}

.ap-reasoning-prose {
  user-select: text;
  color: var(--ap-text-2);
  font-size: 12.5px;
  line-height: 1.62;
  word-break: break-word;

  :deep(p) {
    margin: 0 0 6px;
  }
  :deep(p:last-child) {
    margin-bottom: 0;
  }
  :deep(ul),
  :deep(ol) {
    margin: 2px 0 6px;
    padding-left: 18px;
  }
  :deep(code) {
    padding: 1px 4px;
    border-radius: 4px;
    background: var(--ap-fill-soft);
    font-size: 11.5px;
  }
  :deep(pre) {
    margin: 4px 0 6px;
    padding: 7px 9px;
    border-radius: 8px;
    background: var(--ap-fill-soft);
    overflow-x: auto;
    code {
      padding: 0;
      background: none;
    }
  }
  :deep(h1),
  :deep(h2),
  :deep(h3),
  :deep(h4) {
    margin: 4px 0;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--ap-text);
  }
}

.ap-reason-label-enter-active,
.ap-reason-label-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.22s cubic-bezier(0.16, 1, 0.3, 1),
    filter 0.18s ease;
}
.ap-reason-label-enter-from {
  opacity: 0;
  transform: translateY(5px);
  filter: blur(2px);
}
.ap-reason-label-leave-to {
  opacity: 0;
  transform: translateY(-5px);
  filter: blur(2px);
}

@keyframes apReasonShimmer {
  from {
    background-position: 110% 0;
  }
  to {
    background-position: -110% 0;
  }
}

@keyframes apReasonBreath {
  0%,
  100% {
    opacity: 0.55;
    transform: scale(0.94);
  }
  50% {
    opacity: 1;
    transform: scale(1.06);
  }
}

@media (prefers-reduced-motion: reduce) {
  .shimmer {
    animation: none;
    color: var(--ap-accent);
    background: none;
  }
  .ap-reasoning.is-streaming .ap-reasoning-trigger .brain {
    animation: none;
  }
}
</style>
