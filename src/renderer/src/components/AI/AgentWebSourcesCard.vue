<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  AlertCircle,
  ArrowUpRight,
  ChevronRight,
  FileText,
  Globe,
  Search,
  ShieldCheck
} from 'lucide-vue-next'
import type { AgentMessagePart } from '@common/agent/types'
import ShExpand from './ui/ShExpand.vue'

type ToolPart = Extract<AgentMessagePart, { type: 'tool-call' }>

interface WebSourceItem {
  url: string
  title: string
  snippet: string
  domain: string
  engines: string[]
  deepRead: boolean
}

interface SearchQueryTrace {
  query: string
  modeLabel: string
}

const ENGINE_DISPLAY_NAMES: Record<string, string> = {
  deepseek: 'DeepSeek 搜索',
  searxng: 'SearXNG',
  wikipedia: 'Wikipedia',
  itunes: 'Apple Music',
  musicbrainz: 'MusicBrainz',
  bangumi: 'Bangumi',
  so360: '360搜索'
}

const MODE_LABELS: Record<string, string> = {
  chinese: '中文源',
  global: '全球源',
  encyclopedia: '百科考据',
  verify: '多源核验'
}

const props = defineProps<{
  tools: ToolPart[]
}>()

const emit = defineEmits<{
  (e: 'open-url', url: string): void
}>()

const expanded = ref(false)

function safeHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return rawUrl.replace(/^https?:\/\//i, '').split('/')[0] || 'web'
  }
}

function domainInitial(domain: string): string {
  const clean = domain.replace(/^(?:zh|en|m)\./i, '')
  return (clean[0] || 'W').toUpperCase()
}

const runningTool = computed<ToolPart | null>(() => {
  for (let i = props.tools.length - 1; i >= 0; i--) {
    if (props.tools[i].status === 'running') {
      return props.tools[i]
    }
  }
  return null
})

const runningHeadline = computed(() => {
  const cur = runningTool.value
  if (!cur) return ''
  if (cur.toolName === 'web_fetch') {
    const rawUrl = String(cur.args?.url || '')
    return rawUrl ? `正在读取网页 · ${safeHostname(rawUrl)}` : '正在读取网页正文…'
  }
  const q = String(cur.args?.query || '').trim()
  return q ? `正在在线搜索「${q}」` : '正在在线检索公开网页…'
})

const runningModeBadge = computed(() => {
  const cur = runningTool.value
  if (!cur || cur.toolName !== 'web_search') return ''
  const mode = String(cur.args?.mode || '')
  return MODE_LABELS[mode] || ''
})

const queryTraces = computed<SearchQueryTrace[]>(() => {
  const seen = new Set<string>()
  const list: SearchQueryTrace[] = []
  for (const part of props.tools) {
    if (part.toolName !== 'web_search') continue
    const res =
      part.result && typeof part.result === 'object' ? (part.result as Record<string, any>) : null
    const q = String(res?.query || part.args?.query || '').trim()
    if (!q || seen.has(q)) continue
    seen.add(q)
    const mode = String(res?.mode || part.args?.mode || 'auto')
    list.push({
      query: q,
      modeLabel: MODE_LABELS[mode] || ''
    })
  }
  return list
})

const searchedEngineLabels = computed<string[]>(() => {
  const seen = new Set<string>()
  for (const part of props.tools) {
    if (part.toolName !== 'web_search') continue
    const res =
      part.result && typeof part.result === 'object' ? (part.result as Record<string, any>) : null
    const engines = Array.isArray(res?.searchedEngines) ? res.searchedEngines : []
    for (const eng of engines) {
      const label = ENGINE_DISPLAY_NAMES[String(eng)] || String(eng)
      if (label) seen.add(label)
    }
  }
  return [...seen]
})

const sources = computed<WebSourceItem[]>(() => {
  const byUrl = new Map<string, WebSourceItem>()

  for (const part of props.tools) {
    if (part.status !== 'completed') continue
    const res =
      part.result && typeof part.result === 'object' ? (part.result as Record<string, any>) : null
    if (!res) continue

    if (part.toolName === 'web_search' && Array.isArray(res.results)) {
      for (const item of res.results) {
        const url = String(item?.url || '').trim()
        if (!url) continue
        const key = url.toLowerCase()
        const domain = String(item?.domain || '').trim() || safeHostname(url)
        const title = String(item?.title || '').trim() || domain
        const snippet = String(item?.snippet || '').trim()
        const engines: string[] = Array.isArray(item?.engines)
          ? item.engines.map((e: unknown) => String(e))
          : item?.source
            ? [String(item.source)]
            : []

        const existing = byUrl.get(key)
        if (!existing) {
          byUrl.set(key, {
            url,
            title,
            snippet,
            domain,
            engines: [...new Set(engines)],
            deepRead: false
          })
        } else {
          for (const eng of engines) {
            if (!existing.engines.includes(eng)) existing.engines.push(eng)
          }
          if (snippet.length > existing.snippet.length) existing.snippet = snippet
        }
      }
    } else if (part.toolName === 'web_fetch' && res.ok === true) {
      const url = String(res.finalUrl || res.url || part.args?.url || '').trim()
      if (!url) continue
      const key = url.toLowerCase()
      const domain = safeHostname(url)
      const title = String(res.title || '').trim() || domain
      const rawPreview = String(res.description || res.markdown || '')
        .replace(/[#>*`[\]]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
      const snippet = rawPreview.length > 180 ? `${rawPreview.slice(0, 179)}…` : rawPreview

      const existing = byUrl.get(key)
      if (!existing) {
        byUrl.set(key, {
          url,
          title,
          snippet,
          domain,
          engines: [],
          deepRead: true
        })
      } else {
        existing.deepRead = true
        if (res.title && existing.title === existing.domain) {
          existing.title = title
        }
        if (snippet.length > existing.snippet.length) {
          existing.snippet = snippet
        }
      }
    }
  }

  return [...byUrl.values()]
})

const previewDomains = computed(() => {
  const unique: string[] = []
  for (const s of sources.value) {
    if (s.domain && !unique.includes(s.domain)) {
      unique.push(s.domain)
    }
  }
  return {
    visible: unique.slice(0, 2),
    overflow: Math.max(0, unique.length - 2)
  }
})

const warningMessage = computed(() => {
  if (runningTool.value || sources.value.length > 0) return ''
  for (let i = props.tools.length - 1; i >= 0; i--) {
    const part = props.tools[i]
    if (part.status === 'error') {
      return part.error || '在线搜索请求未成功'
    }
    if (part.status === 'denied') {
      return '已取消本次在线搜索'
    }
    const res =
      part.result && typeof part.result === 'object' ? (part.result as Record<string, any>) : null
    if (part.toolName === 'web_fetch' && res && res.ok === false) {
      return String(res.error || '目标网页暂不可读取')
    }
  }
  if (queryTraces.value.length > 0) {
    return `在线检索「${queryTraces.value[0].query}」未找到匹配的公开网页`
  }
  return ''
})

const triggerSummaryText = computed(() => {
  const count = sources.value.length
  const hasSearch = props.tools.some((t) => t.toolName === 'web_search')
  const deepCount = sources.value.filter((s) => s.deepRead).length
  if (hasSearch) {
    return deepCount > 0 ? `在线搜索 · ${count} 个来源（深读 ${deepCount}）` : `在线搜索 · ${count} 个网页来源`
  }
  return `网页读取 · ${count} 个来源`
})

const canExpand = computed(
  () => sources.value.length > 0 || (!runningTool.value && queryTraces.value.length > 0)
)

function toggleExpand(): void {
  if (!canExpand.value) return
  expanded.value = !expanded.value
}

function formatEngineBadges(engines: string[]): string {
  return engines.map((e) => ENGINE_DISPLAY_NAMES[e] || e).join(' · ')
}
</script>

<template>
  <div class="sh-sources" :class="{ 'is-running': Boolean(runningTool), 'is-open': expanded }">
    <!-- 1. Active Online Search / Page Reading State (shadcn AI WebSearch shimmer header) -->
    <div v-if="runningTool" class="sh-sources-live" role="status" aria-live="polite">
      <span class="live-globe-wrap">
        <Globe :size="12.5" class="live-globe-icon" />
      </span>
      <span class="live-shimmer-text">{{ runningHeadline }}</span>
      <span v-if="runningModeBadge" class="live-mode-tag">{{ runningModeBadge }}</span>
      <span v-if="sources.length > 0" class="live-count-chip">{{ sources.length }}</span>
    </div>

    <!-- 2. Completed shadcn <SourcesTrigger> -->
    <button
      v-else-if="sources.length > 0"
      type="button"
      class="sh-sources-trigger"
      :aria-expanded="expanded"
      @click="toggleExpand"
    >
      <span class="trigger-globe">
        <Globe :size="12.5" />
      </span>

      <span class="trigger-label">{{ triggerSummaryText }}</span>

      <!-- Compact Domain Stack (monogram + short domain, strictly bounded so it never overflows) -->
      <span v-if="previewDomains.visible.length > 0" class="trigger-domains">
        <span
          v-for="dom in previewDomains.visible"
          :key="dom"
          class="domain-chip"
          :title="dom"
        >
          <span class="domain-initial">{{ domainInitial(dom) }}</span>
          <span class="domain-host">{{ dom }}</span>
        </span>
        <span v-if="previewDomains.overflow > 0" class="domain-more">
          +{{ previewDomains.overflow }}
        </span>
      </span>

      <ChevronRight :size="12.5" class="trigger-chev" :class="{ open: expanded }" />
    </button>

    <!-- 2b. Empty / Blocked Online Search Status Pill -->
    <div v-else-if="warningMessage" class="sh-sources-empty" :title="warningMessage">
      <AlertCircle :size="12.5" class="empty-icon" />
      <span class="empty-txt">{{ warningMessage }}</span>
    </div>

    <!-- 3. Expandable shadcn <SourcesContent> + <Source> Citation List -->
    <ShExpand :open="expanded && !runningTool && sources.length > 0" class="sh-sources-expand">
      <div class="sh-sources-content">
        <!-- Query & Multi-Engine Meta Bar -->
        <div
          v-if="queryTraces.length > 0 || searchedEngineLabels.length > 0"
          class="sources-meta-bar"
        >
          <div v-if="queryTraces.length > 0" class="query-chips">
            <span
              v-for="qt in queryTraces"
              :key="qt.query"
              class="query-chip"
              :title="qt.query"
            >
              <Search :size="10.5" class="q-ic" />
              <span class="q-txt">{{ qt.query }}</span>
              <span v-if="qt.modeLabel" class="q-mode">{{ qt.modeLabel }}</span>
            </span>
          </div>
          <div v-if="searchedEngineLabels.length > 0" class="engines-caption">
            检索源：{{ searchedEngineLabels.join(' / ') }}
          </div>
        </div>

        <!-- Individual <Source> Items -->
        <div class="sources-list">
          <div
            v-for="(item, idx) in sources"
            :key="item.url"
            role="link"
            tabindex="0"
            class="sh-source-item"
            :title="item.url"
            @click="emit('open-url', item.url)"
            @keydown.enter.prevent="emit('open-url', item.url)"
            @keydown.space.prevent="emit('open-url', item.url)"
          >
            <div class="source-top">
              <span class="source-index">{{ idx + 1 }}</span>
              <span class="source-title">{{ item.title }}</span>
              <ArrowUpRight :size="12.5" class="source-ext" />
            </div>

            <div class="source-sub">
              <span class="source-domain-badge">
                <span class="monogram">{{ domainInitial(item.domain) }}</span>
                <span class="domain-text">{{ item.domain }}</span>
              </span>

              <span v-if="item.engines.length >= 2" class="source-corroborated">
                <ShieldCheck :size="10.5" />
                <span>{{ item.engines.length }} 源印证</span>
              </span>
              <span v-else-if="item.engines.length === 1" class="source-engine">
                {{ formatEngineBadges(item.engines) }}
              </span>

              <span v-if="item.deepRead" class="source-deep-tag">
                <FileText :size="10" />
                <span>已深读</span>
              </span>
            </div>

            <p v-if="item.snippet" class="source-snippet">{{ item.snippet }}</p>
          </div>
        </div>
      </div>
    </ShExpand>
  </div>
</template>

<style scoped lang="scss">
.sh-sources,
.sh-sources *,
.sh-sources *::before,
.sh-sources *::after {
  box-sizing: border-box;
}

.sh-sources {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  font-family: var(--ap-font);
}

.sh-sources-expand {
  width: 100%;
  max-width: 100%;
  min-width: 0;
}

// 1. Live Online Searching Header (shadcn AI WebSearch state)
.sh-sources-live {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 6.5px;
  max-width: 100%;
  min-width: 0;
  padding: 5.5px 11px 5.5px 7px;
  border-radius: 999px;
  background: var(--ap-accent-soft);
  box-shadow: inset 0 0 0 0.5px color-mix(in srgb, var(--ap-accent) 28%, transparent);
  color: var(--ap-accent);
  font-size: 12px;
  line-height: 1.45;

  .live-globe-wrap {
    width: 19px;
    height: 19px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    flex-shrink: 0;
    background: color-mix(in srgb, var(--ap-accent) 16%, transparent);
  }

  .live-globe-icon {
    animation: shGlobeSpin 2.6s linear infinite;
  }

  .live-shimmer-text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 500;
    background: linear-gradient(
      90deg,
      var(--ap-accent) 0%,
      color-mix(in srgb, var(--ap-accent) 52%, #ffffff) 50%,
      var(--ap-accent) 100%
    );
    background-size: 200% 100%;
    -webkit-background-clip: text;
    background-clip: text;
    -webkit-text-fill-color: transparent;
    animation: shTextShimmer 2s ease-in-out infinite;
  }

  .live-mode-tag,
  .live-count-chip {
    flex-shrink: 0;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 600;
    background: color-mix(in srgb, var(--ap-accent) 15%, transparent);
    color: var(--ap-accent);
  }
}

// 2. Completed shadcn <SourcesTrigger>
.sh-sources-trigger {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 6px;
  max-width: 100%;
  min-width: 0;
  padding: 5.5px 10px 5.5px 7px;
  border-radius: 999px;
  border: 0;
  background: var(--ap-card);
  box-shadow:
    inset 0 0 0 0.5px color-mix(in srgb, var(--ap-accent) 24%, var(--ap-hairline)),
    0 1px 4px rgba(0, 0, 0, 0.03);
  color: var(--ap-text);
  font-family: var(--ap-font);
  font-size: 12px;
  line-height: 1.45;
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    box-shadow 0.16s ease;

  &:hover {
    background: var(--ap-card-hover);
    box-shadow:
      inset 0 0 0 0.5px color-mix(in srgb, var(--ap-accent) 45%, var(--ap-hairline)),
      0 2px 8px rgba(0, 0, 0, 0.06);
  }

  .trigger-globe {
    width: 19px;
    height: 19px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    flex-shrink: 0;
    background: var(--ap-accent-soft);
    color: var(--ap-accent);
  }

  .trigger-label {
    flex-shrink: 0;
    font-weight: 500;
    white-space: nowrap;
  }

  .trigger-domains {
    display: inline-flex;
    align-items: center;
    gap: 3.5px;
    min-width: 0;
    flex: 1;
    overflow: hidden;
  }

  .domain-chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    min-width: 0;
    max-width: 88px;
    padding: 1.5px 5.5px 1.5px 3px;
    border-radius: 999px;
    background: var(--ap-fill-soft);
    box-shadow: inset 0 0 0 0.5px var(--ap-hairline-soft);
    color: var(--ap-text-2);
    font-size: 10.2px;

    .domain-initial {
      width: 12px;
      height: 12px;
      border-radius: 50%;
      display: grid;
      place-items: center;
      flex-shrink: 0;
      font-size: 8px;
      font-weight: 700;
      background: var(--ap-fill);
      color: var(--ap-text);
    }

    .domain-host {
      min-width: 0;
      line-height: 1.35;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  .domain-more {
    flex-shrink: 0;
    padding: 1.5px 5px;
    border-radius: 999px;
    background: var(--ap-fill-soft);
    color: var(--ap-text-2);
    font-size: 10.2px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .trigger-chev {
    flex-shrink: 0;
    color: var(--ap-text-3);
    transition: transform 0.2s cubic-bezier(0.32, 0.72, 0, 1);

    &.open {
      transform: rotate(90deg);
      color: var(--ap-accent);
    }
  }
}

.sh-sources-empty {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 6px;
  max-width: 100%;
  min-width: 0;
  padding: 5px 10px;
  border-radius: 999px;
  background: var(--ap-fill-soft);
  box-shadow: inset 0 0 0 0.5px var(--ap-hairline-soft);
  color: var(--ap-text-2);
  font-size: 11.5px;
  line-height: 1.45;

  .empty-icon {
    flex-shrink: 0;
    color: var(--ap-warning);
  }

  .empty-txt {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

// 3. Expanded shadcn <SourcesContent> & <Source> items
.sh-sources-content {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  margin-top: 6px;
  padding: 10px;
  border-radius: 14px;
  background: var(--ap-card);
  box-shadow:
    inset 0 0 0 0.5px var(--ap-hairline),
    var(--ap-shadow-card);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sources-meta-bar {
  width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 5px;
  padding-bottom: 7px;
  border-bottom: 0.5px solid var(--ap-hairline-soft);

  .query-chips {
    width: 100%;
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .query-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
    min-width: 0;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--ap-fill-soft);
    color: var(--ap-text-2);
    font-size: 11px;

    .q-ic {
      flex-shrink: 0;
    }

    .q-txt {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .q-mode {
      flex-shrink: 0;
      padding: 0.5px 5px;
      border-radius: 999px;
      background: var(--ap-accent-soft);
      color: var(--ap-accent);
      font-size: 9.8px;
      font-weight: 600;
    }
  }

  .engines-caption {
    max-width: 100%;
    font-size: 10.5px;
    color: var(--ap-text-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.sources-list {
  display: block;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  max-height: 264px;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: auto;
  scrollbar-color: auto;
  padding-right: 2px;

  & > .sh-source-item + .sh-source-item {
    margin-top: 6px;
  }

  &::-webkit-scrollbar {
    width: 10px;
    height: 0;
    background: transparent;
  }
  &::-webkit-scrollbar-button {
    display: none;
  }
  &::-webkit-scrollbar-track {
    margin-block: 4px;
    background: transparent;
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

.sh-source-item {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  gap: 4.5px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  margin: 0;
  text-align: left;
  padding: 8.5px 10px;
  border-radius: 10px;
  border: 0;
  appearance: none;
  background: var(--ap-fill-soft);
  box-shadow: inset 0 0 0 0.5px transparent;
  color: var(--ap-text);
  font-family: var(--ap-font);
  line-height: 1.45;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    box-shadow 0.15s ease;

  &:hover {
    background: var(--ap-card-hover);
    box-shadow: inset 0 0 0 0.5px var(--ap-hairline);

    .source-ext {
      color: var(--ap-accent);
    }

    .source-title {
      color: var(--ap-accent);
    }
  }

  .source-top {
    width: 100%;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .source-index {
    width: 16px;
    height: 16px;
    border-radius: 5px;
    display: grid;
    place-items: center;
    flex-shrink: 0;
    background: var(--ap-accent-soft);
    color: var(--ap-accent);
    font-size: 10px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }

  .source-title {
    flex: 1;
    min-width: 0;
    font-size: 12.4px;
    font-weight: 600;
    line-height: 1.45;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    transition: color 0.14s ease;
  }

  .source-ext {
    flex-shrink: 0;
    color: var(--ap-text-3);
    transition: color 0.14s ease;
  }

  .source-sub {
    width: 100%;
    min-width: 0;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
    padding-left: 22px;
    font-size: 10.5px;
    color: var(--ap-text-2);
  }

  .source-domain-badge {
    display: inline-flex;
    align-items: center;
    gap: 3.5px;
    min-width: 0;
    max-width: 100%;
    font-weight: 500;

    .monogram {
      width: 12px;
      height: 12px;
      border-radius: 3.5px;
      display: grid;
      place-items: center;
      flex-shrink: 0;
      font-size: 8.5px;
      font-weight: 700;
      background: var(--ap-fill);
      color: var(--ap-text);
    }

    .domain-text {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  .source-corroborated {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    gap: 2.5px;
    padding: 0.5px 5.5px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--ap-success) 13%, transparent);
    color: var(--ap-success);
    font-size: 10px;
    font-weight: 600;
  }

  .source-engine {
    flex-shrink: 0;
    padding: 0.5px 5px;
    border-radius: 999px;
    background: var(--ap-fill);
    color: var(--ap-text-2);
    font-size: 9.8px;
  }

  .source-deep-tag {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    gap: 2.5px;
    padding: 0.5px 5.5px;
    border-radius: 999px;
    background: var(--ap-accent-soft);
    color: var(--ap-accent);
    font-size: 10px;
    font-weight: 600;
  }

  .source-snippet {
    width: 100%;
    min-width: 0;
    margin: 0;
    padding-left: 22px;
    font-size: 11.4px;
    line-height: 1.46;
    color: var(--ap-text-2);
    overflow-wrap: anywhere;
    word-break: break-word;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
}

@keyframes shGlobeSpin {
  0% {
    transform: rotate(0deg);
  }
  100% {
    transform: rotate(360deg);
  }
}

@keyframes shTextShimmer {
  0%,
  100% {
    background-position: 0% 50%;
  }
  50% {
    background-position: 100% 50%;
  }
}
</style>
