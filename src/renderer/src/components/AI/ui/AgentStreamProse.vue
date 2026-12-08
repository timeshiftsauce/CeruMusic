<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { gsap } from 'gsap'
import { marked } from 'marked'
import DOMPurify from 'dompurify'

const props = defineProps<{
  text: string
  streaming: boolean
}>()

const emit = defineEmits<{
  (e: 'prose-click', event: MouseEvent): void
}>()

interface RevealedChunk {
  id: number
  domStart: number
  domEnd: number
  bornAt: number
}

const CHUNK_ANIM_MS = 340
const NORMAL_STEP_GAP_MS = 26
const BURST_STEP_GAP_MS = 16

const bubbleRef = ref<HTMLElement | null>(null)
const proseRef = ref<HTMLElement | null>(null)

// Historical messages mounted in completed state render immediately with zero artificial delay.
const hasStreamedLive = ref(props.streaming)
const isDraining = ref(props.streaming)
const revealedRawLen = ref(props.streaming ? 0 : props.text.length)

let chunkSeq = 0
let lastDomCharCount = 0
let lastStepAt = 0
let revealedChunks: RevealedChunk[] = []
let rafId: number | null = null
let settleTimer: number | null = null
let resizeObs: ResizeObserver | null = null
let lastBubbleHeight = -1
let heightReady = false

const cjkSegmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new (Intl as any).Segmenter('zh-CN', { granularity: 'word' })
    : null

function isCjkChar(ch: string): boolean {
  const code = ch.charCodeAt(0)
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0x3000 && code <= 0x303f) ||
    (code >= 0xff00 && code <= 0xffef)
  )
}

/**
 * Adaptive chunk slicer:
 * - Normal token trickle (`backlog <= 14`): advances in delicate 2~4 CJK char word segments.
 * - Medium burst (`14 < backlog <= 40`): advances 6~11 chars so it stays snappy.
 * - Large simultaneous burst (`backlog > 40`): splits the burst into ~4 rapid sub-waves
 *   snapped to word/punctuation boundaries so large responses drain in < 90ms without piling up!
 */
function computeAdaptiveStepLength(remaining: string): number {
  const backlog = remaining.length
  if (backlog <= 0) return 0

  let prefixLen = 0
  const mdPrefix = remaining.match(/^(?:\n+|\s*[-*>+]+\s+|\s*#{1,4}\s+|\s*\d+\.\s+|\*\*|`+)/)
  if (mdPrefix) {
    prefixLen = mdPrefix[0].length
    if (prefixLen >= backlog) return backlog
  }

  const body = remaining.slice(prefixLen)
  if (!body) return prefixLen

  // Fast multi-slice catch-up when a big network chunk arrives all at once
  if (backlog > 40) {
    const targetSlice = Math.max(12, Math.ceil(body.length / 4))
    let cut = Math.min(body.length, targetSlice)
    // Snap forward up to +6 chars to hit a natural punctuation / space / newline boundary
    const maxLookahead = Math.min(body.length, cut + 6)
    while (cut < maxLookahead && !/[，。！？、；：\s\n~～）)】》]/.test(body[cut - 1])) {
      cut++
    }
    return Math.min(backlog, prefixLen + cut)
  }

  const minStep = backlog > 14 ? 5 : 2
  const maxStep = backlog > 26 ? 10 : backlog > 14 ? 7 : 4

  const ws = body.match(/^\s+/)
  if (ws && ws[0].length === body.length) return backlog

  const asciiWord = body.match(/^\s*[A-Za-z0-9_./:@?=&%#-]+(?:\s+)?/)
  if (asciiWord && !isCjkChar(body.trimStart()[0] || '')) {
    const firstWordLen = asciiWord[0].length
    if (backlog > 14 && body.length > firstWordLen) {
      const twoWords = body.match(/^(?:\s*[A-Za-z0-9_./:@?=&%#-]+\s*){1,2}/)
      if (twoWords) return Math.min(backlog, prefixLen + twoWords[0].length)
    }
    return Math.min(backlog, prefixLen + Math.max(2, firstWordLen))
  }

  let acc = 0
  if (cjkSegmenter) {
    for (const seg of cjkSegmenter.segment(body)) {
      const piece = String(seg.segment || '')
      if (!piece) continue
      if (acc >= minStep && acc + piece.length > maxStep) {
        break
      }
      acc += piece.length
      if (acc >= maxStep) break
    }
  }

  if (acc <= 0) {
    acc = Math.min(body.length, minStep + 1)
  } else if (acc < minStep && body.length > acc) {
    acc = Math.min(body.length, minStep)
  }

  while (acc < body.length && /^[，。！？、；：”’）》】~～…]/.test(body.slice(acc))) {
    acc += 1
  }

  return Math.min(backlog, prefixLen + acc)
}

function closeUnbalancedMarkdown(raw: string): string {
  let out = raw
  const fenceCount = (out.match(/```/g) || []).length
  if (fenceCount % 2 === 1) {
    return `${out}\n\`\`\``
  }
  const lastNewline = out.lastIndexOf('\n')
  const tailLine = out.slice(lastNewline + 1)
  const backticks = (tailLine.match(/`/g) || []).length
  if (backticks % 2 === 1) {
    out += '`'
  }
  const boldMarkers = (out.match(/\*\*/g) || []).length
  if (boldMarkers % 2 === 1) {
    out += '**'
  }
  return out
}

function parseSanitizedMarkdown(raw: string): string {
  if (!raw) return ''
  try {
    const parsed = marked.parse(raw, { async: false, breaks: true, gfm: true }) as string
    const clean = DOMPurify.sanitize(parsed, {
      ADD_ATTR: ['target', 'rel']
    })
    return clean
      .replace(/<a\s+href=/gi, '<a target="_blank" rel="noopener noreferrer" href=')
      .replace(/<table>/gi, '<div class="ap-table-wrap"><table>')
      .replace(/<\/table>/gi, '</table></div>')
  } catch {
    return DOMPurify.sanitize(raw)
  }
}

function countVisibleTextChars(root: Node): number {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let total = 0
  while (walker.nextNode()) {
    total += walker.currentNode.nodeValue?.length || 0
  }
  return total
}

function appendInlineCaret(container: HTMLElement): void {
  const caret = document.createElement('span')
  caret.className = 'ap-stream-caret'
  caret.setAttribute('aria-hidden', 'true')

  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  let lastTextNode: Text | null = null
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    if (node.nodeValue && node.nodeValue.trim().length > 0) {
      lastTextNode = node
    } else if (!lastTextNode) {
      lastTextNode = node
    }
  }

  if (lastTextNode && lastTextNode.parentNode) {
    lastTextNode.parentNode.insertBefore(caret, lastTextNode.nextSibling)
  } else {
    container.appendChild(caret)
  }
}

function renderStreamingDom(recordNewChunkAt?: number): void {
  const host = proseRef.value
  if (!host) return

  const fullTarget = props.text
  if (!hasStreamedLive.value || (!props.streaming && !isDraining.value)) {
    host.innerHTML = parseSanitizedMarkdown(fullTarget)
    lastDomCharCount = host.textContent?.length || 0
    return
  }

  const clampedLen = Math.min(revealedRawLen.value, fullTarget.length)
  const rawSlice = fullTarget.slice(0, clampedLen)
  const balancedHtml = parseSanitizedMarkdown(closeUnbalancedMarkdown(rawSlice))

  const tpl = document.createElement('template')
  tpl.innerHTML = balancedHtml
  const frag = tpl.content
  const totalDomChars = countVisibleTextChars(frag)

  if (recordNewChunkAt !== undefined) {
    if (totalDomChars < lastDomCharCount) {
      lastDomCharCount = Math.max(0, totalDomChars - 2)
    }
    if (totalDomChars > lastDomCharCount) {
      revealedChunks.push({
        id: ++chunkSeq,
        domStart: lastDomCharCount,
        domEnd: totalDomChars,
        bornAt: recordNewChunkAt
      })
    }
    lastDomCharCount = totalDomChars
  }

  const now = performance.now()
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  // Keep only chunks still inside their 340ms fade + 4px-unblur transition window
  revealedChunks = revealedChunks.filter(
    (c) => now - c.bornAt < CHUNK_ANIM_MS && c.domEnd > c.domStart
  )

  if (!reducedMotion && revealedChunks.length > 0) {
    const animStartOffset = revealedChunks[0].domStart
    const textNodes: Array<{ node: Text; start: number; end: number }> = []
    const walker = document.createTreeWalker(frag, NodeFilter.SHOW_TEXT)
    let pos = 0
    while (walker.nextNode()) {
      const node = walker.currentNode as Text
      const len = node.nodeValue?.length || 0
      if (len > 0) {
        textNodes.push({ node, start: pos, end: pos + len })
        pos += len
      }
    }

    for (const entry of textNodes) {
      if (entry.end <= animStartOffset) continue
      const rawNodeText = entry.node.nodeValue || ''
      const replacement = document.createDocumentFragment()
      let localIdx = 0

      for (const chunk of revealedChunks) {
        if (chunk.domEnd <= entry.start || chunk.domStart >= entry.end) continue
        const overlapStart = Math.max(entry.start, chunk.domStart) - entry.start
        const overlapEnd = Math.min(entry.end, chunk.domEnd) - entry.start

        if (overlapStart > localIdx) {
          replacement.appendChild(
            document.createTextNode(rawNodeText.slice(localIdx, overlapStart))
          )
        }
        if (overlapEnd > overlapStart) {
          const elapsed = Math.max(0, Math.round(now - chunk.bornAt))
          const span = document.createElement('span')
          span.className = 'ap-stream-chunk'
          span.style.animationDelay = `-${elapsed}ms`
          span.textContent = rawNodeText.slice(overlapStart, overlapEnd)
          replacement.appendChild(span)
          localIdx = overlapEnd
        }
      }

      if (localIdx < rawNodeText.length) {
        replacement.appendChild(document.createTextNode(rawNodeText.slice(localIdx)))
      }

      entry.node.parentNode?.replaceChild(replacement, entry.node)
    }
  }

  const wrap = document.createElement('div')
  wrap.appendChild(frag)
  if (props.streaming || isDraining.value) {
    appendInlineCaret(wrap)
  }

  host.innerHTML = wrap.innerHTML
}

function scheduleFinalSettle(): void {
  if (settleTimer !== null) window.clearTimeout(settleTimer)
  settleTimer = window.setTimeout(() => {
    settleTimer = null
    if (!props.streaming && revealedRawLen.value >= props.text.length) {
      isDraining.value = false
      revealedChunks = []
      renderStreamingDom()
      if (bubbleRef.value) {
        gsap.killTweensOf(bubbleRef.value)
        gsap.set(bubbleRef.value, { height: 'auto', overflow: 'visible' })
      }
    }
  }, CHUNK_ANIM_MS + 30)
}

function tickFrame(now: number): void {
  rafId = null
  const target = props.text
  if (revealedRawLen.value > target.length) {
    revealedRawLen.value = target.length
  }

  const backlog = target.length - revealedRawLen.value
  if (backlog > 0) {
    isDraining.value = true
    const minGap = backlog > 14 ? BURST_STEP_GAP_MS : NORMAL_STEP_GAP_MS
    if (now - lastStepAt >= minGap) {
      lastStepAt = now
      const remaining = target.slice(revealedRawLen.value)
      const stepLen = computeAdaptiveStepLength(remaining)
      revealedRawLen.value = Math.min(target.length, revealedRawLen.value + stepLen)
      renderStreamingDom(now)
    }
    rafId = requestAnimationFrame(tickFrame)
    return
  }

  // Caught up with latest `props.text`
  if (props.streaming) {
    // Keep caret alive while waiting for next network token
    return
  }

  renderStreamingDom()
  scheduleFinalSettle()
}

function ensurePacerRunning(): void {
  hasStreamedLive.value = true
  isDraining.value = true
  if (rafId === null) {
    rafId = requestAnimationFrame(tickFrame)
  }
}

function stopPacer(): void {
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
}

/**
 * Smoothly grows `.imessage-assistant` bubble height as lines wrap or paragraphs appear.
 */
function syncBubbleHeight(): void {
  const bubble = bubbleRef.value
  const prose = proseRef.value
  if (!bubble || !prose) return

  const style = window.getComputedStyle(bubble)
  const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0)
  const nextHeight = Math.ceil(prose.getBoundingClientRect().height + padY)
  if (nextHeight <= 0) return

  if (
    !heightReady ||
    lastBubbleHeight < 0 ||
    (!props.streaming && !isDraining.value) ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ) {
    lastBubbleHeight = nextHeight
    return
  }

  if (Math.abs(nextHeight - lastBubbleHeight) < 1.5) return

  const currentVisualHeight = Math.ceil(bubble.getBoundingClientRect().height) || lastBubbleHeight
  lastBubbleHeight = nextHeight

  gsap.to(bubble, {
    height: nextHeight,
    startAt: { height: currentVisualHeight, overflow: 'hidden' },
    duration: 0.2,
    ease: 'power2.out',
    overwrite: true,
    onComplete: () => {
      gsap.set(bubble, {
        height: 'auto',
        overflow: !props.streaming && !isDraining.value ? 'visible' : 'hidden'
      })
    }
  })
}

const isActivelyTyping = computed(() => props.streaming || isDraining.value)

watch(
  () => [props.text, props.streaming] as const,
  ([nextText, nextStreaming]) => {
    if (nextStreaming) {
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer)
        settleTimer = null
      }
      ensurePacerRunning()
    } else if (hasStreamedLive.value && revealedRawLen.value < nextText.length) {
      ensurePacerRunning()
    } else {
      stopPacer()
      revealedRawLen.value = nextText.length
      renderStreamingDom()
      if (hasStreamedLive.value) {
        scheduleFinalSettle()
      }
    }
  }
)

onMounted(() => {
  renderStreamingDom()
  if (props.streaming) {
    ensurePacerRunning()
  }
  nextTick(() => {
    if (bubbleRef.value && proseRef.value) {
      lastBubbleHeight = Math.ceil(bubbleRef.value.getBoundingClientRect().height)
      resizeObs = new ResizeObserver(() => syncBubbleHeight())
      resizeObs.observe(proseRef.value)
      requestAnimationFrame(() => {
        heightReady = true
      })
    }
  })
})

onBeforeUnmount(() => {
  stopPacer()
  if (settleTimer !== null) window.clearTimeout(settleTimer)
  resizeObs?.disconnect()
  if (bubbleRef.value) gsap.killTweensOf(bubbleRef.value)
})
</script>

<template>
  <div
    ref="bubbleRef"
    class="imessage-assistant"
    :class="{ 'is-typing': isActivelyTyping }"
  >
    <div
      ref="proseRef"
      class="ap-prose"
      @click="emit('prose-click', $event)"
    ></div>
  </div>
</template>

<style scoped lang="scss">
.imessage-assistant {
  max-width: 96%;
  padding: 12px 15px;
  border-radius: 18px 18px 18px 5px;
  background: var(--ap-card);
  box-shadow:
    inset 0 0 0 0.5px var(--ap-hairline-soft),
    var(--ap-shadow-card);
  overflow: hidden;
  will-change: height;
}

.ap-prose {
  user-select: text;
  font-size: 13.5px;
  line-height: 1.68;
  letter-spacing: 0.004em;
  color: var(--ap-text);
  word-break: break-word;

  // Word-chunk progressive fade-in: transparent + 4px blur -> crisp clarity
  :deep(.ap-stream-chunk) {
    display: inline;
    animation: apWordBlurFadeIn 0.34s cubic-bezier(0.22, 1, 0.36, 1) both;
    will-change: opacity, filter;
  }

  // Inline trailing blinking cursor walking right behind the newest word chunk
  :deep(.ap-stream-caret) {
    display: inline-block;
    width: 2px;
    height: 1.06em;
    margin-left: 2.5px;
    vertical-align: -0.17em;
    border-radius: 999px;
    background: var(--ap-accent);
    box-shadow: 0 0 6px rgba(0, 122, 255, 0.35);
    animation: apCaretBlink 0.9s cubic-bezier(0.4, 0, 0.6, 1) infinite;
    pointer-events: none;
  }

  :deep(> *:first-child) {
    margin-top: 0 !important;
  }

  :deep(> *:last-child) {
    margin-bottom: 0 !important;
  }

  :deep(p) {
    margin: 0 0 9px;
  }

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

  :deep(.ap-table-wrap) {
    width: 100%;
    margin: 9px 0;
    overflow-x: auto;
    border-radius: 10px;
    box-shadow: inset 0 0 0 0.5px var(--ap-hairline);
    background: var(--ap-fill-soft);

    &::-webkit-scrollbar {
      height: 4px;
    }
    &::-webkit-scrollbar-thumb {
      border-radius: 999px;
      background: rgba(128, 128, 134, 0.24);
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

  :deep(img) {
    display: block;
    max-width: 100%;
    max-height: 280px;
    width: auto;
    height: auto;
    margin: 8px 0;
    border-radius: 10px;
    object-fit: contain;
    background: var(--ap-fill-soft);
    box-shadow: 0 0 0 0.5px var(--ap-hairline-soft);
    cursor: zoom-in;
    transition: opacity 0.16s ease;

    &:hover {
      opacity: 0.92;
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

@keyframes apWordBlurFadeIn {
  0% {
    opacity: 0;
    filter: blur(4px);
  }
  100% {
    opacity: 1;
    filter: blur(0);
  }
}

@keyframes apCaretBlink {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.18;
  }
}
</style>
