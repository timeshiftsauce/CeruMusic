<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { gsap } from 'gsap'
import { AlertTriangle, Check, ChevronRight, Copy, Disc3, Play, X } from 'lucide-vue-next'
import { desktopBridge } from '@renderer/services/desktopBridge'
import { useAgentStore } from '@renderer/store/Agent'
import { useAuthStore } from '@renderer/store/Auth'
import { formatFishAmount } from '@common/fish/types'
import { MessagePlugin } from '@renderer/plugin/notifications'
import { sanitizeAssistantText } from '@common/agent/toolNegotiation'
import type {
  AgentApprovalDecision,
  AgentMessage,
  AgentMessagePart,
  AgentTrackPreview,
  AgentUserInputAnswerItem
} from '@common/agent/types'
import AgentInteractivePromptCard from './AgentInteractivePromptCard.vue'
import AgentWebSourcesCard from './AgentWebSourcesCard.vue'
import AgentStreamProse from './ui/AgentStreamProse.vue'
import AgentReasoning from './ui/AgentReasoning.vue'
import ShButton from './ui/ShButton.vue'
import ShExpand from './ui/ShExpand.vue'
import ShSmoothSize from './ui/ShSmoothSize.vue'

type ToolPart = Extract<AgentMessagePart, { type: 'tool-call' }>

type TimelineSegment =
  | {
      kind: 'reasoning'
      key: string
      text: string
      startedAt?: number
      endedAt?: number
      isTailSegment: boolean
    }
  | {
      kind: 'text'
      key: string
      text: string
      isLastText: boolean
      isTailSegment: boolean
    }
  | {
      kind: 'tool-group'
      key: string
      tools: ToolPart[]
      webTools: ToolPart[]
      runningTool: ToolPart | null
      finishedTools: ToolPart[]
      approvalTools: ToolPart[]
      promptTools: ToolPart[]
      tracks: AgentTrackPreview[]
      hasError: boolean
    }

const props = defineProps<{
  message: AgentMessage
}>()

const emit = defineEmits<{
  (
    e: 'decide-approval',
    payload: { toolCallId: string; decision: AgentApprovalDecision['decision'] }
  ): void
  (
    e: 'submit-user-input',
    payload: {
      toolCallId: string
      action: 'submit' | 'skip'
      answers?: Record<string, AgentUserInputAnswerItem>
    }
  ): void
  (e: 'play-track', track: AgentTrackPreview): void
  (e: 'open-settings'): void
  (e: 'open-wallet'): void
}>()

const agentStore = useAgentStore()
const authStore = useAuthStore()
const rootEl = ref<HTMLElement | null>(null)
const expandedGroups = reactive<Record<string, boolean>>({})
const expandedTrackGroups = reactive<Record<string, boolean>>({})
const localCoverMap = reactive<Record<string, string>>({})
const loadingLocalCoverIds = new Set<string>()
const copied = ref(false)
const previewVisible = ref(false)
const previewImages = ref<string[]>([])
const previewIndex = ref(0)
let gsapCtx: gsap.Context | null = null

onMounted(() => {
  if (!rootEl.value) return
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  gsapCtx = gsap.context(() => {
    gsap.fromTo(
      rootEl.value,
      { autoAlpha: 0, y: 8 },
      { autoAlpha: 1, y: 0, duration: 0.26, ease: 'power3.out', clearProps: 'transform,visibility' }
    )
  }, rootEl.value)
})

onUnmounted(() => {
  gsapCtx?.revert()
})

/** Intercept images (lightbox preview) and external links inside assistant prose */
function handleProseClick(event: MouseEvent): void {
  const target = event.target as HTMLElement | null
  const img = target?.closest('img') as HTMLImageElement | null
  if (img) {
    const clickedSrc = img.currentSrc || img.getAttribute('src')?.trim()
    if (clickedSrc) {
      event.preventDefault()
      event.stopPropagation()
      const allImgs = Array.from(rootEl.value?.querySelectorAll('.ap-prose img') ?? [])
        .map((el) => (el as HTMLImageElement).currentSrc || el.getAttribute('src')?.trim() || '')
        .filter(Boolean)
      const images = allImgs.length > 0 ? allImgs : [clickedSrc]
      const idx = images.indexOf(clickedSrc)
      previewImages.value = images
      previewIndex.value = idx >= 0 ? idx : 0
      previewVisible.value = true
      return
    }
  }

  const anchor = target?.closest('a')
  if (!anchor) return
  const href = anchor.getAttribute('href')?.trim()
  if (!href) return
  if (href.startsWith('http://') || href.startsWith('https://')) {
    event.preventDefault()
    event.stopPropagation()
    void agentStore.openExternalLink(href)
  }
}

function collectUniqueTracks(tools: ToolPart[]): AgentTrackPreview[] {
  const map = new Map<string, AgentTrackPreview>()
  for (const part of tools) {
    if (!part.tracks?.length) continue
    for (const trk of part.tracks) {
      const k = `${trk.source}:${trk.songmid}`
      if (!map.has(k)) map.set(k, trk)
    }
  }
  return [...map.values()]
}

function isPurePromptTool(part: ToolPart): boolean {
  return part.toolName === 'present_options' || part.toolName === 'ask_user_question'
}

function isWebSearchTool(part: ToolPart): boolean {
  return (
    part.category === 'web' || part.toolName === 'web_search' || part.toolName === 'web_fetch'
  )
}

function isInteractivePromptTool(part: ToolPart): boolean {
  if (isPurePromptTool(part)) return true
  if (part.status === 'awaiting-input' || Boolean(agentStore.pendingPrompts[part.toolCallId])) {
    return true
  }
  const res =
    part.result && typeof part.result === 'object' ? (part.result as Record<string, any>) : null
  return Boolean(res?.promptPayload)
}

/**
 * Builds an authentic chronological timeline from `message.parts`:
 * Text -> Tool Batch (collapsed trace + tracks + interactive prompt / confirmation) -> Text -> ...
 * Task plans (`update_task_plan`) are pinned at the bottom composer dock so they never get scrolled away.
 */
const timelineSegments = computed<TimelineSegment[]>(() => {
  const rawSegments: Array<
    | { kind: 'reasoning'; key: string; text: string; startedAt?: number; endedAt?: number }
    | { kind: 'text'; key: string; text: string }
    | { kind: 'tool-group'; key: string; tools: ToolPart[] }
  > = []

  for (let i = 0; i < props.message.parts.length; i++) {
    const part = props.message.parts[i]
    if (part.type === 'reasoning') {
      if (!part.text.trim()) continue
      rawSegments.push({
        kind: 'reasoning',
        key: `rs_${i}`,
        text: part.text.trim(),
        startedAt: part.startedAt,
        endedAt: part.endedAt
      })
    } else if (part.type === 'text') {
      const cleaned =
        props.message.role === 'assistant' ? sanitizeAssistantText(part.text) : part.text
      const trimmed = cleaned.trim()
      if (!trimmed) continue
      const prev = rawSegments[rawSegments.length - 1]
      if (prev && prev.kind === 'text') {
        prev.text = `${prev.text}\n\n${trimmed}`
      } else {
        rawSegments.push({
          kind: 'text',
          key: `txt_${i}`,
          text: trimmed
        })
      }
    } else if (part.type === 'tool-call') {
      const prev = rawSegments[rawSegments.length - 1]
      if (prev && prev.kind === 'tool-group') {
        prev.tools.push(part)
      } else {
        rawSegments.push({
          kind: 'tool-group',
          key: `tg_${part.toolCallId || i}`,
          tools: [part]
        })
      }
    }
  }

  // Locate final text block for copy action placement
  let lastTextIdx = -1
  for (let i = rawSegments.length - 1; i >= 0; i--) {
    if (rawSegments[i].kind === 'text') {
      lastTextIdx = i
      break
    }
  }

  return rawSegments.map((seg, idx): TimelineSegment => {
    if (seg.kind === 'reasoning') {
      return { ...seg, isTailSegment: idx === rawSegments.length - 1 }
    }
    if (seg.kind === 'text') {
      return {
        kind: 'text',
        key: seg.key,
        text: seg.text,
        isLastText: idx === lastTextIdx,
        isTailSegment: idx === rawSegments.length - 1
      }
    }

    const webTools = seg.tools.filter((t) => isWebSearchTool(t) && t.status !== 'awaiting-approval')

    const promptTools = seg.tools.filter(
      (t) =>
        isInteractivePromptTool(t) &&
        (t.status === 'awaiting-input' || t.status === 'completed')
    )

    const finishedTools = seg.tools.filter((t) => {
      if (t.toolName === 'update_task_plan' || isWebSearchTool(t)) return false
      if (t.status !== 'completed' && t.status !== 'error' && t.status !== 'denied') {
        return false
      }
      if (t.status === 'completed' && isPurePromptTool(t)) {
        return false
      }
      return true
    })
    const approvalTools = seg.tools.filter((t) => t.status === 'awaiting-approval')
    let runningTool: ToolPart | null = null
    for (let j = seg.tools.length - 1; j >= 0; j--) {
      if (
        seg.tools[j].status === 'running' &&
        !isPurePromptTool(seg.tools[j]) &&
        !isWebSearchTool(seg.tools[j]) &&
        seg.tools[j].toolName !== 'update_task_plan'
      ) {
        runningTool = seg.tools[j]
        break
      }
    }

    return {
      kind: 'tool-group',
      key: seg.key,
      tools: seg.tools,
      webTools,
      runningTool,
      finishedTools,
      approvalTools,
      promptTools,
      tracks: collectUniqueTracks(seg.tools),
      hasError: finishedTools.some((t) => t.status === 'error')
    }
  })
})

function resolveTrackCover(trk: AgentTrackPreview): string {
  if (trk.img) return trk.img
  if (trk.source === 'local' && trk.songmid) {
    return localCoverMap[String(trk.songmid)] || ''
  }
  return ''
}

watch(
  timelineSegments,
  (segments) => {
    const missingIds: string[] = []
    for (const seg of segments) {
      if (seg.kind !== 'tool-group') continue
      for (const trk of seg.tracks) {
        const id = String(trk.songmid || '')
        if (
          trk.source === 'local' &&
          !trk.img &&
          id &&
          !(id in localCoverMap) &&
          !loadingLocalCoverIds.has(id)
        ) {
          loadingLocalCoverIds.add(id)
          missingIds.push(id)
        }
      }
    }
    if (!missingIds.length || !desktopBridge.api?.localMusic?.getCoversBase64) return
    void desktopBridge.api.localMusic
      .getCoversBase64(missingIds)
      .then((covers: Record<string, string>) => {
        for (const id of missingIds) {
          localCoverMap[id] = covers?.[id] || ''
          loadingLocalCoverIds.delete(id)
        }
      })
      .catch(() => {
        for (const id of missingIds) {
          loadingLocalCoverIds.delete(id)
        }
      })
  },
  { immediate: true }
)

const fullAssistantText = computed(() =>
  timelineSegments.value
    .filter((s): s is Extract<TimelineSegment, { kind: 'text' }> => s.kind === 'text')
    .map((s) => s.text)
    .join('\n\n')
)

const isWaitingFirstToken = computed(
  () => props.message.status === 'streaming' && timelineSegments.value.length === 0
)

const needsKeyCheckAction = computed(
  () =>
    Boolean(props.message.error) &&
    !props.message.errorCode &&
    (props.message.error!.includes('Key') ||
      props.message.error!.includes('密钥') ||
      props.message.error!.includes('401'))
)

const isManagedGateError = computed(
  () => props.message.status === 'error' && Boolean(props.message.errorCode)
)

const managedUsageFootnote = computed(() => {
  const u = props.message.usageMeta
  if (!u || props.message.status !== 'completed' || u.costMilli <= 0) return ''
  return `消耗 ${formatFishAmount(u.costMilli, 3)} 小鱼干 · ${u.modelName}`
})

function toggleGroupExpand(key: string): void {
  expandedGroups[key] = !expandedGroups[key]
}

function toggleTrackGroupExpand(key: string): void {
  expandedTrackGroups[key] = !expandedTrackGroups[key]
}

function displayedTracksFor(seg: Extract<TimelineSegment, { kind: 'tool-group' }>): AgentTrackPreview[] {
  return expandedTrackGroups[seg.key] ? seg.tracks.slice(0, 20) : seg.tracks.slice(0, 4)
}

function summarizeToolGroup(seg: Extract<TimelineSegment, { kind: 'tool-group' }>): string {
  if (seg.runningTool) {
    const doneCount = seg.finishedTools.length
    return doneCount > 0
      ? `正在${seg.runningTool.title}… (已完成 ${doneCount} 步)`
      : `正在${seg.runningTool.title}…`
  }
  const list = seg.finishedTools
  if (!list.length) return ''
  const last = list[list.length - 1]
  const lastText = last.error || last.summary || last.title
  if (list.length === 1) return lastText
  return `已执行 ${list.length} 步 · ${lastText}`
}

function friendlyApprovalTitle(part: ToolPart): string {
  if (part.toolName === 'playlist_delete') return '确认删除本地歌单'
  if (part.toolName === 'plugin_uninstall') return '确认卸载插件'
  if (part.toolName === 'plugin_set_enabled') {
    return part.args?.enabled ? '确认启用插件' : '确认停用插件'
  }
  return `确认执行 · ${part.title}`
}

function friendlyApprovalHint(part: ToolPart): string {
  const args = part.args || {}
  if (part.toolName === 'playlist_delete') {
    const name = args.playlistName || args.playlistId ? `「${args.playlistName || args.playlistId}」` : '该歌单'
    return `即将永久删除歌单${name}，删除后无法恢复。`
  }
  if (part.toolName === 'plugin_uninstall') {
    const name = args.pluginName ? `「${args.pluginName}」` : '该插件'
    return `即将卸载插件${name}并清理其配置。`
  }
  if (part.toolName === 'plugin_set_enabled') {
    const name = args.pluginName ? `「${args.pluginName}」` : '该插件'
    return `是否${args.enabled ? '启用' : '停用'}插件${name}？`
  }
  if (part.toolName === 'plugin_market_install') {
    const name = args.pluginIdOrName ? `「${args.pluginIdOrName}」` : '该市场插件'
    return `即将从澜音官方插件市场安装或更新插件${name}（含 SHA-256 完整性校验），是否继续？`
  }
  return `即将执行「${part.title}」，请确认是否继续。`
}

async function copyReply(): Promise<void> {
  if (!fullAssistantText.value) return
  try {
    await navigator.clipboard.writeText(fullAssistantText.value)
    copied.value = true
    MessagePlugin.success('已复制到剪贴板')
    window.setTimeout(() => {
      copied.value = false
    }, 1600)
  } catch {
    MessagePlugin.warning('复制失败')
  }
}
</script>

<template>
  <article ref="rootEl" class="ap-msg" :class="`is-${message.role}`">
    <!-- iMessage User Bubble -->
    <div v-if="message.role === 'user'" class="imessage-user">
      <template v-for="(part, idx) in message.parts" :key="idx">
        <p v-if="part.type === 'text'">{{ part.text }}</p>
      </template>
    </div>

    <!-- Chronological Apple Intelligence Assistant Turn -->
    <div v-else class="ap-turn">
      <!-- Breathing Typing Dots before first part arrives -->
      <Transition name="ap-part">
        <div v-if="isWaitingFirstToken" class="imessage-typing" aria-label="思考中">
          <span></span><span></span><span></span>
        </div>
      </Transition>

      <!-- Render every segment strictly in real chronological execution order! -->
      <template v-for="seg in timelineSegments" :key="seg.key">
        <!-- 0. 思考过程（AI Elements Reasoning 语义：流式展开、结束后自动收起） -->
        <AgentReasoning
          v-if="seg.kind === 'reasoning'"
          :text="seg.text"
          :streaming="message.status === 'streaming' && seg.isTailSegment"
          :started-at="seg.startedAt"
          :ended-at="seg.endedAt"
        />

        <!-- A. Assistant Text Bubble (progressive 2~4 char word blur-fade + walking cursor + smooth height growth) -->
        <div v-else-if="seg.kind === 'text'" class="ap-bubble-wrap">
          <AgentStreamProse
            :text="seg.text"
            :streaming="message.status === 'streaming' && seg.isTailSegment"
            @prose-click="handleProseClick"
          />

          <!-- Clean non-overlapping whisper action row below final reply bubble -->
          <div v-if="seg.isLastText && message.status === 'completed'" class="ap-bubble-actions">
            <button
              type="button"
              class="ap-action-chip"
              :title="copied ? '已复制' : '复制回复'"
              @click="copyReply"
            >
              <Check v-if="copied" :size="11.5" />
              <Copy v-else :size="11.5" />
              <span>{{ copied ? '已复制' : '复制' }}</span>
            </button>
            <span v-if="managedUsageFootnote" class="ap-usage-note">
              {{ managedUsageFootnote }}
            </span>
          </div>
        </div>

        <!-- B. Chronological Tool Batch (shadcn Online Sources + Local App Trace + Tracks + Active Tail Confirmation) -->
        <div v-else class="ap-tool-segment">
          <!-- 0. Dedicated shadcn AI <Sources> Component for Online Web Search & Web Reading -->
          <AgentWebSourcesCard
            v-if="seg.webTools.length > 0"
            :tools="seg.webTools"
            @open-url="(u) => agentStore.openExternalLink(u)"
          />

          <!-- 1. Compact Collapsible Step Capsule for In-App Actions (bounded height when expanded so 20+ steps never flood UI) -->
          <div
            v-if="seg.runningTool || seg.finishedTools.length > 0"
            class="ap-trace-group"
          >
            <button
              type="button"
              class="ap-trace-pill"
              :class="{
                running: Boolean(seg.runningTool),
                clickable: seg.finishedTools.length > 1,
                err: seg.hasError && !seg.runningTool
              }"
              @click="seg.finishedTools.length > 1 && toggleGroupExpand(seg.key)"
            >
              <span v-if="seg.runningTool" class="pulse-dot"></span>
              <ChevronRight
                v-else-if="seg.finishedTools.length > 1"
                :size="12"
                class="chev"
                :class="{ open: expandedGroups[seg.key] }"
              />
              <Check v-else :size="12" class="check" />

              <span class="trace-label">{{ summarizeToolGroup(seg) }}</span>

              <span v-if="seg.finishedTools.length > 1" class="trace-count">
                {{ expandedGroups[seg.key] ? '收起' : `${seg.finishedTools.length} 步` }}
              </span>
            </button>

            <ShExpand :open="Boolean(expandedGroups[seg.key]) && seg.finishedTools.length > 1">
              <div class="ap-trace-scroll-box">
                <div
                  v-for="(step, sIdx) in seg.finishedTools"
                  :key="step.toolCallId"
                  class="detail-row"
                  :class="`is-${step.status}`"
                >
                  <span class="step-idx">{{ sIdx + 1 }}.</span>
                  <Check v-if="step.status === 'completed'" :size="11" class="step-ic ok" />
                  <X v-else :size="11" class="step-ic fail" />
                  <span class="step-txt">{{ step.error || step.summary || step.title }}</span>
                </div>
              </div>
            </ShExpand>
          </div>

          <!-- 2. Apple Music Track Preview Card produced by this step -->
          <ShSmoothSize v-if="seg.tracks.length > 0">
            <div class="apple-music-list">
              <div
                v-for="(trk, tIdx) in displayedTracksFor(seg)"
                :key="`${trk.source}-${trk.songmid}-${tIdx}`"
                class="am-track"
                title="点击播放"
                @click="emit('play-track', trk)"
              >
                <div class="am-art">
                  <img v-if="resolveTrackCover(trk)" :src="resolveTrackCover(trk)" alt="" loading="lazy" />
                  <Disc3 v-else :size="17" />
                  <div class="am-play">
                    <Play :size="13" fill="currentColor" />
                  </div>
                </div>
                <div class="am-meta">
                  <div class="am-title">{{ trk.name }}</div>
                  <div class="am-sub">
                    {{ trk.singer }}<template v-if="trk.albumName"> — {{ trk.albumName }}</template>
                  </div>
                </div>
                <span v-if="trk.interval" class="am-time">{{ trk.interval }}</span>
              </div>

              <button
                v-if="seg.tracks.length > 4"
                type="button"
                class="am-more"
                @click="toggleTrackGroupExpand(seg.key)"
              >
                {{
                  expandedTrackGroups[seg.key]
                    ? '收起曲目'
                    : `展开全部 ${Math.min(20, seg.tracks.length)} 首歌曲`
                }}
              </button>
            </div>
          </ShSmoothSize>

          <!-- 2b. Interactive Question & Quick Options Card (`ask_user_question` / `present_options`) -->
          <AgentInteractivePromptCard
            v-for="promptPart in seg.promptTools"
            :key="promptPart.toolCallId"
            :part="promptPart"
            :live-payload="agentStore.pendingPrompts[promptPart.toolCallId]?.payload"
            @submit="(payload) => emit('submit-user-input', payload)"
          />

          <!-- 3. Pending Confirmation Card — always positioned at the active chronological tail! -->
          <div
            v-for="part in seg.approvalTools"
            :key="part.toolCallId"
            class="ap-confirm"
          >
            <div class="confirm-head">
              <span class="confirm-badge">
                <AlertTriangle :size="13" />
              </span>
              <span class="confirm-title">{{ friendlyApprovalTitle(part) }}</span>
            </div>
            <p class="confirm-text">{{ friendlyApprovalHint(part) }}</p>
            <div class="confirm-btns">
              <ShButton
                variant="secondary"
                size="sm"
                @click="emit('decide-approval', { toolCallId: part.toolCallId, decision: 'deny' })"
              >
                取消
              </ShButton>
              <ShButton
                variant="brand"
                size="sm"
                @click="
                  emit('decide-approval', { toolCallId: part.toolCallId, decision: 'approve-once' })
                "
              >
                确认执行
              </ShButton>
            </div>
          </div>
        </div>
      </template>

      <!-- Managed AI Gate / Billing Error Recovery Card -->
      <div v-if="isManagedGateError" class="ap-confirm managed-gate">
        <div class="confirm-head">
          <span class="confirm-badge">
            <AlertTriangle :size="13" />
          </span>
          <span class="confirm-title">{{ message.error || '小酱暂时开小差了，请稍后再试' }}</span>
        </div>
        <div class="confirm-btns">
          <ShButton
            v-if="message.errorCode === 'UNAUTHENTICATED'"
            variant="brand"
            size="sm"
            @click="authStore.login()"
          >
            登录澜音账号
          </ShButton>
          <ShButton
            v-else-if="message.errorCode === 'INSUFFICIENT_FISH' || message.errorCode === 'WALLET_FROZEN'"
            variant="brand"
            size="sm"
            @click="emit('open-wallet')"
          >
            {{ message.errorCode === 'WALLET_FROZEN' ? '查看钱包状态' : '前往充值小鱼干' }}
          </ShButton>
          <ShButton variant="secondary" size="sm" @click="emit('open-settings')">
            切换自带 Key
          </ShButton>
        </div>
      </div>

      <!-- Whisper Caption on Failed Delivery -->
      <div v-else-if="message.error && !fullAssistantText" class="imessage-failed-caption">
        <span>未能完成回复</span>
        <button
          v-if="needsKeyCheckAction"
          type="button"
          class="caption-link"
          @click="emit('open-settings')"
        >
          检查密钥设置
        </button>
      </div>
    </div>

    <t-image-viewer
      v-model:visible="previewVisible"
      v-model:index="previewIndex"
      :images="previewImages"
      :z-index="3000"
      attach="body"
      close-on-overlay
    />
  </article>
</template>

<style scoped lang="scss">
.ap-msg {
  display: flex;
  flex-direction: column;
  width: 100%;
  font-family: var(--ap-font);
  user-select: none;

  &.is-user {
    align-items: flex-end;
  }

  &.is-assistant {
    align-items: flex-start;
  }
}

.imessage-user {
  max-width: 82%;
  padding: 9px 14px;
  border-radius: 18px 18px 4px 18px;
  background: var(--ap-accent);
  color: #ffffff;
  box-shadow: 0 2px 8px rgba(0, 122, 255, 0.16);

  p {
    margin: 0;
    user-select: text;
    font-size: 13.5px;
    line-height: 1.54;
    letter-spacing: -0.005em;
    white-space: pre-wrap;
    word-break: break-word;
  }
}

.ap-turn {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}

.ap-usage-note {
  font-size: 11px;
  color: var(--ap-text-3, rgba(120, 128, 144, 0.85));
  font-variant-numeric: tabular-nums;
  margin-left: 4px;
}

.ap-bubble-wrap {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;

  &:hover .ap-bubble-actions {
    opacity: 1;
  }
}

.ap-tool-segment {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}

.ap-part-enter-active,
.ap-part-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}
.ap-part-enter-from,
.ap-part-leave-to {
  opacity: 0;
  transform: scale(0.95);
}

.imessage-typing {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 11px 15px;
  border-radius: 18px 18px 18px 5px;
  background: var(--ap-card);
  box-shadow: var(--ap-shadow-card);

  span {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--ap-text-3);
    animation: apDot 1.3s infinite ease-in-out;

    &:nth-child(2) {
      animation-delay: 0.16s;
    }
    &:nth-child(3) {
      animation-delay: 0.32s;
    }
  }
}

@keyframes apDot {
  0%,
  80%,
  100% {
    opacity: 0.35;
    transform: scale(0.85);
  }
  40% {
    opacity: 1;
    transform: scale(1.1);
  }
}

// Compact Collapsible Tool Trace Capsule + Scroll-Bounded Step Drawer
.ap-trace-group {
  width: 100%;
  display: flex;
  flex-direction: column;
}

.ap-trace-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  width: fit-content;
  padding: 4.5px 10px 4.5px 8px;
  border-radius: 999px;
  border: 0;
  background: var(--ap-fill-soft);
  box-shadow: inset 0 0 0 0.5px var(--ap-hairline-soft);
  color: var(--ap-text-2);
  font-family: var(--ap-font);
  font-size: 11.8px;
  line-height: 1.3;
  cursor: default;
  transition:
    background-color 0.16s ease,
    color 0.16s ease;

  &.clickable {
    cursor: pointer;
    &:hover {
      background: var(--ap-fill);
      color: var(--ap-text);
    }
  }

  &.running {
    color: var(--ap-accent);
    background: rgba(0, 122, 255, 0.08);
  }

  .pulse-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--ap-accent);
    flex-shrink: 0;
    animation: apDot 1.2s infinite ease-in-out;
  }

  .check {
    color: var(--ap-accent);
    flex-shrink: 0;
  }

  .chev {
    flex-shrink: 0;
    color: var(--ap-text-3);
    transition: transform 0.22s cubic-bezier(0.32, 0.72, 0, 1);
    &.open {
      transform: rotate(90deg);
    }
  }

  .trace-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .trace-count {
    flex-shrink: 0;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--ap-card);
    color: var(--ap-text-3);
    font-size: 10.5px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }
}

.ap-trace-scroll-box {
  margin-top: 6px;
  max-height: 168px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: auto;
  scrollbar-color: auto;
  padding: 7px 10px;
  border-radius: 12px;
  background: var(--ap-fill-soft);
  box-shadow: inset 0 0 0 0.5px var(--ap-hairline-soft);
  display: flex;
  flex-direction: column;
  gap: 4px;

  &::-webkit-scrollbar {
    width: 5px;
  }
  &::-webkit-scrollbar-button {
    display: none;
  }
  &::-webkit-scrollbar-track {
    background: transparent;
  }
  &::-webkit-scrollbar-thumb {
    border-radius: 4px;
    background: var(--ap-scrollbar-thumb, rgba(91, 91, 91, 0.28));
  }
  &::-webkit-scrollbar-thumb:hover {
    background: var(--ap-scrollbar-thumb-hover, rgba(91, 91, 91, 0.46));
  }

  .detail-row {
    display: flex;
    align-items: flex-start;
    gap: 5px;
    font-size: 11.5px;
    line-height: 1.45;
    color: var(--ap-text-2);

    &.is-error,
    &.is-denied {
      color: var(--ap-text-3);
    }

    .step-idx {
      flex-shrink: 0;
      min-width: 16px;
      color: var(--ap-text-3);
      font-variant-numeric: tabular-nums;
    }

    .step-ic {
      flex-shrink: 0;
      margin-top: 2px;
      &.ok {
        color: var(--ap-accent);
      }
      &.fail {
        color: #ff9500;
      }
    }

    .step-txt {
      flex: 1;
      min-width: 0;
      word-break: break-word;
    }
  }
}

// Elevated Bottom-Tail Action Sheet Confirmation Card
.ap-confirm {
  width: 100%;
  padding: 13px 15px;
  border-radius: 16px;
  background: var(--ap-card-solid);
  box-shadow:
    inset 0 0 0 1px rgba(255, 149, 0, 0.28),
    0 8px 24px rgba(0, 0, 0, 0.08);
  display: flex;
  flex-direction: column;
  gap: 9px;

  .confirm-head {
    display: flex;
    align-items: center;
    gap: 7px;

    .confirm-badge {
      width: 22px;
      height: 22px;
      border-radius: 6px;
      background: rgba(255, 149, 0, 0.14);
      color: #ff9500;
      display: grid;
      place-items: center;
      flex-shrink: 0;
    }

    .confirm-title {
      font-size: 13px;
      font-weight: 600;
      color: var(--ap-text);
    }
  }

  .confirm-text {
    margin: 0;
    font-size: 12.5px;
    line-height: 1.52;
    color: var(--ap-text-2);
  }

  .confirm-btns {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 2px;
  }
}

// Apple Music Up-Next Track List
.apple-music-list {
  width: 100%;
  border-radius: 15px;
  background: var(--ap-card);
  box-shadow:
    inset 0 0 0 0.5px var(--ap-hairline-soft),
    var(--ap-shadow-card);
  overflow: hidden;
}

.am-track {
  position: relative;
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 8px 12px;
  cursor: pointer;
  transition: background-color 0.16s ease;

  &:not(:last-of-type)::after {
    content: '';
    position: absolute;
    left: 63px;
    right: 0;
    bottom: 0;
    height: 0.5px;
    background: var(--ap-hairline-soft);
  }

  &:hover {
    background: var(--ap-fill-soft);
    .am-play {
      opacity: 1;
    }
  }

  .am-art {
    position: relative;
    width: 40px;
    height: 40px;
    border-radius: 8px;
    overflow: hidden;
    flex-shrink: 0;
    background: var(--ap-fill-soft);
    color: var(--ap-text-2);
    display: grid;
    place-items: center;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);

    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }

    .am-play {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      background: rgba(0, 0, 0, 0.38);
      backdrop-filter: blur(2px);
      color: #ffffff;
      opacity: 0;
      transition: opacity 0.16s ease;
    }
  }

  .am-meta {
    flex: 1;
    min-width: 0;

    .am-title {
      font-size: 13px;
      font-weight: 500;
      color: var(--ap-text);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .am-sub {
      margin-top: 1.5px;
      font-size: 11.5px;
      color: var(--ap-text-2);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  .am-time {
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    color: var(--ap-text-3);
    flex-shrink: 0;
  }
}

.am-more {
  width: 100%;
  padding: 8.5px 12px;
  border: 0;
  border-top: 0.5px solid var(--ap-hairline-soft);
  background: transparent;
  color: var(--ap-accent);
  font-family: var(--ap-font);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;

  &:hover {
    background: var(--ap-fill-soft);
  }
}

// Assistant Bubble & Editorial Apple Markdown Typography
.imessage-assistant {
  max-width: 96%;
  padding: 12px 15px;
  border-radius: 18px 18px 18px 5px;
  background: var(--ap-card);
  box-shadow:
    inset 0 0 0 0.5px var(--ap-hairline-soft),
    var(--ap-shadow-card);
  overflow: hidden;
}

.ap-bubble-actions {
  display: flex;
  align-items: center;
  padding-left: 4px;
  opacity: 0;
  transition: opacity 0.16s ease;

  .ap-action-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: var(--ap-text-3);
    font-family: var(--ap-font);
    font-size: 11px;
    cursor: pointer;
    transition:
      color 0.14s ease,
      background-color 0.14s ease;

    &:hover {
      color: var(--ap-text-2);
      background: var(--ap-fill-soft);
    }
  }
}

.ap-prose {
  font-size: 13.5px;
  line-height: 1.68;
  letter-spacing: 0.004em;
  color: var(--ap-text);
  word-break: break-word;

  :deep(> *:first-child) {
    margin-top: 0 !important;
  }

  :deep(> *:last-child) {
    margin-bottom: 0 !important;
  }

  :deep(p) {
    margin: 0 0 9px;
  }

  // Proportionally-scaled side-sheet headings (never oversized browser h1/h2)
  :deep(h1),
  :deep(h2),
  :deep(h3),
  :deep(h4) {
    color: var(--ap-text);
    font-weight: 600;
    letter-spacing: -0.015em;
    line-height: 1.38;
  }

  :deep(h1) {
    font-size: 15.5px;
    margin: 14px 0 7px;
  }

  :deep(h2) {
    font-size: 14.5px;
    margin: 13px 0 6px;
    padding-bottom: 4px;
    border-bottom: 0.5px solid var(--ap-hairline-soft);
  }

  :deep(h3) {
    font-size: 13.8px;
    margin: 11px 0 5px;
  }

  :deep(h4) {
    font-size: 13.5px;
    margin: 9px 0 4px;
  }

  // Crisp CJK-friendly lists & numbered markers
  :deep(ul),
  :deep(ol) {
    margin: 7px 0 9px;
    padding-left: 20px;
  }

  :deep(ul ul),
  :deep(ol ul),
  :deep(ul ol),
  :deep(ol ol) {
    margin: 3px 0 4px;
  }

  :deep(li) {
    margin: 3.5px 0;
    padding-left: 2px;
    line-height: 1.62;

    &::marker {
      color: var(--ap-text-3);
      font-size: 12px;
      font-variant-numeric: tabular-nums;
    }

    > p {
      margin: 0 0 4px;
    }
  }

  :deep(strong) {
    font-weight: 600;
    color: var(--ap-text);
  }

  :deep(em) {
    font-style: italic;
    color: var(--ap-text-2);
  }

  // Editorial lyric & hot-comment blockquote card
  :deep(blockquote) {
    margin: 9px 0;
    padding: 8px 12px;
    border-left: 2.5px solid var(--ap-accent);
    border-radius: 0 10px 10px 0;
    background: var(--ap-fill-soft);
    color: var(--ap-text-2);
    font-size: 12.8px;
    line-height: 1.64;

    p {
      margin: 0 0 5px;
      &:last-child {
        margin-bottom: 0;
      }
    }
  }

  // Apple Inset-Grouped GFM Table styling
  :deep(.ap-table-wrap) {
    width: 100%;
    margin: 9px 0;
    overflow-x: auto;
    scrollbar-width: auto;
    scrollbar-color: auto;
    border-radius: 10px;
    box-shadow: inset 0 0 0 0.5px var(--ap-hairline);
    background: var(--ap-fill-soft);

    &::-webkit-scrollbar {
      height: 5px;
    }
    &::-webkit-scrollbar-button {
      display: none;
    }
    &::-webkit-scrollbar-track {
      background: transparent;
    }
    &::-webkit-scrollbar-thumb {
      border-radius: 4px;
      background: var(--ap-scrollbar-thumb, rgba(91, 91, 91, 0.28));
    }
  }

  :deep(table) {
    width: 100%;
    border-collapse: collapse;
    font-size: 12.3px;
    line-height: 1.45;
    font-variant-numeric: tabular-nums;
  }

  :deep(thead) {
    background: rgba(128, 128, 134, 0.08);
    border-bottom: 0.5px solid var(--ap-hairline);
  }

  :deep(th) {
    padding: 7px 10px;
    text-align: left;
    font-weight: 600;
    color: var(--ap-text-2);
    white-space: nowrap;
  }

  :deep(td) {
    padding: 6.5px 10px;
    color: var(--ap-text);
    border-top: 0.5px solid var(--ap-hairline-soft);
    vertical-align: top;
  }

  :deep(tbody tr:hover) {
    background: rgba(128, 128, 134, 0.05);
  }

  :deep(hr) {
    border: 0;
    height: 0.5px;
    background: var(--ap-hairline);
    margin: 11px 0;
  }

  :deep(a) {
    color: var(--ap-accent);
    text-decoration: none;
    border-bottom: 0.5px solid rgba(0, 122, 255, 0.35);
    cursor: pointer;
    transition: border-color 0.14s ease;

    &:hover {
      border-bottom-color: var(--ap-accent);
    }
  }

  :deep(code) {
    padding: 1.5px 5.5px;
    border-radius: 5px;
    font-family: 'SF Mono', 'JetBrains Mono', ui-monospace, Consolas, monospace;
    font-size: 12px;
    background: var(--ap-fill-soft);
    box-shadow: inset 0 0 0 0.5px var(--ap-hairline-soft);
    color: var(--ap-text);
  }

  :deep(pre) {
    margin: 9px 0;
    padding: 10px 12px;
    border-radius: 11px;
    background: var(--ap-fill-soft);
    box-shadow: inset 0 0 0 0.5px var(--ap-hairline-soft);
    overflow-x: auto;
    line-height: 1.54;

    code {
      padding: 0;
      background: transparent;
      box-shadow: none;
      font-size: 11.8px;
    }
  }
}

.imessage-failed-caption {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 2px 4px;
  font-size: 11.5px;
  color: var(--ap-text-3);

  .caption-link {
    border: 0;
    padding: 0;
    background: transparent;
    color: var(--ap-accent);
    font-family: var(--ap-font);
    font-size: 11.5px;
    cursor: pointer;

    &:hover {
      text-decoration: underline;
    }
  }
}
</style>
