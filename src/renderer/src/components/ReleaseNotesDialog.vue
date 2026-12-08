<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  AccordionContent,
  AccordionHeader,
  AccordionItem,
  AccordionRoot,
  AccordionTrigger,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle
} from 'reka-ui'
import {
  Calendar,
  ChevronDown,
  ExternalLink,
  History,
  RefreshCw,
  Tag,
  X
} from 'lucide-vue-next'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { runStaggerReveal } from '@renderer/composables/useAppleFluidMotion'

interface GitHubRelease {
  id: number
  name: string | null
  tag_name: string
  body: string | null
  html_url: string
  published_at: string | null
  prerelease: boolean
}

const REPOSITORY = 'timeshiftsauce/CeruMusic'
const RELEASES_URL = `https://github.com/${REPOSITORY}/releases`
const RELEASES_API_URL = `https://api.github.com/repos/${REPOSITORY}/releases`
const PAGE_SIZE = 25

const visible = ref(false)
const releases = ref<GitHubRelease[]>([])
const loading = ref(false)
const error = ref('')
const page = ref(0)
const hasMore = ref(true)
const expandedRelease = ref<string>('')
const hasLoaded = ref(false)
const totalReleaseCount = ref<number | null>(null)
const listRef = ref<HTMLElement | null>(null)
let countRequestStarted = false
let revealCtx: ReturnType<typeof runStaggerReveal> = null

const formattedReleases = computed(() =>
  releases.value.map((release, idx) => ({
    ...release,
    isLatest: idx === 0,
    formattedDate: release.published_at
      ? new Date(release.published_at).toLocaleDateString('zh-CN', {
          year: 'numeric',
          month: 'long',
          day: 'numeric'
        })
      : '日期未知',
    notesHtml: renderMarkdown(release.body)
  }))
)

function renderMarkdown(source: string | null) {
  if (!source?.trim()) return '<p>此版本没有提供更新说明。</p>'
  try {
    return DOMPurify.sanitize(
      marked.parse(source, { async: false, gfm: true, breaks: true }) as string
    )
  } catch {
    return DOMPurify.sanitize(`<pre>${source}</pre>`)
  }
}

async function loadReleases() {
  if (loading.value || !hasMore.value) return
  loading.value = true
  error.value = ''
  const nextPage = page.value + 1
  const wasEmpty = releases.value.length === 0
  try {
    const response = await fetch(`${RELEASES_API_URL}?per_page=${PAGE_SIZE}&page=${nextPage}`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(15000)
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const result = (await response.json()) as GitHubRelease[]
    if (!Array.isArray(result)) throw new Error('Invalid GitHub response')
    const valid = result.filter((release) => typeof release.tag_name === 'string')
    releases.value.push(...valid)
    if (wasEmpty && valid.length > 0 && !expandedRelease.value) {
      expandedRelease.value = String(valid[0].id)
    }
    page.value = nextPage
    hasMore.value = result.length === PAGE_SIZE
    hasLoaded.value = true

    if (wasEmpty && valid.length > 0) {
      await nextTick()
      revealCtx?.revert()
      revealCtx = runStaggerReveal(listRef.value, '.rn-item', {
        y: 12,
        stagger: 0.032,
        duration: 0.36
      })
    }
  } catch {
    error.value = '无法获取更新日志，请检查网络连接后重试。'
  } finally {
    loading.value = false
  }
}

async function loadReleaseCount() {
  if (countRequestStarted) return
  countRequestStarted = true
  try {
    const response = await fetch(`${RELEASES_API_URL}?per_page=1&page=1`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(15000)
    })
    if (!response.ok) {
      countRequestStarted = false
      return
    }
    const pagination = response.headers.get('Link') || ''
    const lastPage = pagination.match(/[?&]page=(\d+)>;\s*rel="last"/)
    if (lastPage) {
      totalReleaseCount.value = Number(lastPage[1])
    } else {
      const result = (await response.json()) as GitHubRelease[]
      if (Array.isArray(result)) totalReleaseCount.value = result.length
    }
  } catch {
    countRequestStarted = false
  }
}

function onReleaseListScroll(event: Event) {
  const list = event.currentTarget as HTMLElement
  if (list.scrollHeight - list.scrollTop - list.clientHeight < 80) {
    void loadReleases()
  }
}

function open() {
  visible.value = true
}

function openGitHubReleases() {
  window.open(RELEASES_URL, '_blank')
}

watch(visible, async (isVisible) => {
  if (isVisible) {
    if (!hasLoaded.value) {
      void loadReleases()
    } else {
      await nextTick()
      revealCtx?.revert()
      revealCtx = runStaggerReveal(listRef.value, '.rn-item', {
        y: 10,
        stagger: 0.025,
        duration: 0.34
      })
    }
    void loadReleaseCount()
  } else {
    revealCtx?.revert()
    revealCtx = null
  }
})

onBeforeUnmount(() => {
  revealCtx?.revert()
})

defineExpose({ open })
</script>

<template>
  <DialogRoot v-model:open="visible">
    <DialogPortal>
      <Transition name="apple-overlay">
        <DialogOverlay v-if="visible" class="au-overlay" />
      </Transition>

      <Transition name="apple-sheet">
        <DialogContent v-if="visible" class="rn-sheet" @escape-key-down="visible = false">
          <header class="rn-header">
            <div class="rn-hero">
              <div class="rn-squircle">
                <History :size="20" />
              </div>
              <div class="rn-titles">
                <DialogTitle class="rn-title">版本更新日志</DialogTitle>
                <DialogDescription class="rn-subtitle">
                  <span v-if="hasLoaded">
                    {{
                      totalReleaseCount === null
                        ? `已加载 ${releases.length} 个历史版本`
                        : `共 ${totalReleaseCount} 个正式与预览版本`
                    }}
                  </span>
                  <span v-else>同步自 GitHub 官方发行记录</span>
                </DialogDescription>
              </div>
            </div>

            <div class="rn-head-actions">
              <button type="button" class="rn-gh-btn" @click="openGitHubReleases">
                <span>GitHub Releases</span>
                <ExternalLink :size="12.5" />
              </button>
              <DialogClose as-child>
                <button type="button" class="au-close-btn" aria-label="关闭">
                  <X :size="15" />
                </button>
              </DialogClose>
            </div>
          </header>

          <div class="rn-body">
            <Transition name="au-list-swap" mode="out-in">
              <div
                v-if="loading && !releases.length"
                key="loading"
                class="rn-skeleton-wrap"
                role="status"
              >
                <div
                  v-for="idx in 4"
                  :key="idx"
                  class="au-skeleton-row"
                  :style="{ '--sk-delay': `${(idx - 1) * 80}ms` }"
                >
                  <div class="au-sk-circle"></div>
                  <div class="au-sk-lines">
                    <div class="au-sk-line is-w1"></div>
                    <div class="au-sk-line is-w2"></div>
                  </div>
                  <div class="au-sk-pill"></div>
                </div>
              </div>

              <div
                v-else-if="error && !releases.length"
                key="error"
                class="rn-empty-state"
                role="alert"
              >
                <p>{{ error }}</p>
                <button type="button" class="au-btn is-primary" @click="loadReleases">
                  <RefreshCw :size="13.5" />
                  <span>重新加载</span>
                </button>
              </div>

              <div
                v-else-if="hasLoaded && !releases.length"
                key="empty"
                class="rn-empty-state"
              >
                <p>暂时没有可显示的 Release 记录。</p>
              </div>

              <div
                v-else
                key="list"
                ref="listRef"
                class="rn-scroll-list"
                @scroll.passive="onReleaseListScroll"
              >
                <AccordionRoot
                  v-model="expandedRelease"
                  type="single"
                  collapsible
                  class="rn-accordion"
                >
                  <AccordionItem
                    v-for="release in formattedReleases"
                    :key="release.id"
                    :value="String(release.id)"
                    class="rn-item"
                  >
                    <AccordionHeader class="rn-item-header">
                      <AccordionTrigger class="rn-trigger">
                        <div class="rn-trigger-main">
                          <div class="rn-version-row">
                            <span class="rn-version-name">
                              {{ release.name || release.tag_name }}
                            </span>
                            <span v-if="release.isLatest && !release.prerelease" class="rn-pill is-latest">
                              最新
                            </span>
                            <span v-if="release.prerelease" class="rn-pill is-pre">预发布</span>
                          </div>
                          <div class="rn-meta">
                            <span class="rn-meta-chip">
                              <Tag :size="11" />
                              {{ release.tag_name }}
                            </span>
                            <span class="rn-meta-chip">
                              <Calendar :size="11" />
                              {{ release.formattedDate }}
                            </span>
                          </div>
                        </div>
                        <ChevronDown :size="16" class="rn-chevron" aria-hidden="true" />
                      </AccordionTrigger>
                    </AccordionHeader>

                    <AccordionContent class="rn-content">
                      <div class="rn-content-inner">
                        <div class="au-markdown" v-html="release.notesHtml"></div>
                        <a
                          class="rn-detail-link"
                          :href="release.html_url"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <span>在 GitHub 查看此版本详情</span>
                          <ExternalLink :size="12.5" aria-hidden="true" />
                        </a>
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                </AccordionRoot>

                <div v-if="loading" class="rn-more-state" role="status">
                  <RefreshCw :size="13" class="is-spin" />
                  <span>正在加载更多历史版本…</span>
                </div>
                <div v-else-if="error" class="rn-more-state is-err" role="alert">
                  <span>{{ error }}</span>
                  <button type="button" class="rn-inline-retry" @click="loadReleases">
                    重试
                  </button>
                </div>
              </div>
            </Transition>
          </div>
        </DialogContent>
      </Transition>
    </DialogPortal>
  </DialogRoot>
</template>

<style lang="scss">
.rn-sheet {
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
  width: min(720px, calc(100vw - 36px));
  max-height: min(84vh, 720px);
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
}

.rn-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 20px 22px 16px;
  border-bottom: 1px solid color-mix(in srgb, var(--au-border) 65%, transparent);
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--au-accent) 5%, transparent) 0%,
    transparent 100%
  );
  flex-shrink: 0;
}

.rn-hero {
  display: flex;
  align-items: center;
  gap: 13px;
  min-width: 0;
  flex: 1;
}

.rn-squircle {
  width: 44px;
  height: 44px;
  border-radius: 13px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  color: var(--au-accent);
  background: var(--au-accent-soft);
  border: 1px solid color-mix(in srgb, var(--au-accent) 22%, transparent);
}

.rn-titles {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.rn-title {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.rn-subtitle {
  margin: 0;
  font-size: 12px;
  color: var(--au-text-2);
  font-variant-numeric: tabular-nums;
}

.rn-head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.rn-gh-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid var(--au-border);
  background: var(--au-surface-subtle);
  color: var(--au-text-1);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    color 0.16s ease,
    transform 0.18s cubic-bezier(0.34, 1.56, 0.64, 1);

  &:hover {
    border-color: var(--au-accent);
    color: var(--au-accent);
    transform: translateY(-0.5px);
  }

  &:active {
    transform: scale(0.96);
  }
}

.rn-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.rn-skeleton-wrap {
  padding: 16px 22px 20px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.rn-empty-state {
  min-height: 220px;
  padding: 28px 22px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  color: var(--au-text-2);
  font-size: 13.5px;
  text-align: center;

  p {
    margin: 0;
  }
}

/* 唯一滚动层，透明轨道单细条 */
.rn-scroll-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 22px 20px;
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

.rn-accordion {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.rn-item {
  border-radius: 15px;
  background: var(--au-surface-subtle);
  border: 1.5px solid var(--au-border);
  overflow: hidden;
  transition:
    border-color 0.22s cubic-bezier(0.16, 1, 0.3, 1),
    background-color 0.22s cubic-bezier(0.16, 1, 0.3, 1),
    box-shadow 0.24s cubic-bezier(0.16, 1, 0.3, 1);

  &:hover {
    border-color: color-mix(in srgb, var(--au-accent) 36%, var(--au-border));
  }

  &[data-state='open'] {
    border-color: color-mix(in srgb, var(--au-accent) 55%, var(--au-border));
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.08);
  }
}

.rn-item-header {
  margin: 0;
}

.rn-trigger {
  appearance: none;
  width: 100%;
  border: none;
  background: transparent;
  color: inherit;
  text-align: left;
  padding: 13px 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  cursor: pointer;

  .rn-chevron {
    flex-shrink: 0;
    color: var(--au-text-2);
    transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
  }

  &[data-state='open'] .rn-chevron {
    transform: rotate(180deg);
    color: var(--au-accent);
  }
}

.rn-trigger-main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.rn-version-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.rn-version-name {
  font-size: 14.2px;
  font-weight: 650;
  letter-spacing: -0.01em;
}

.rn-pill {
  font-size: 10.5px;
  font-weight: 600;
  padding: 1.5px 8px;
  border-radius: 999px;

  &.is-latest {
    color: #16a34a;
    background: rgba(34, 197, 94, 0.14);
  }

  &.is-pre {
    color: #d97706;
    background: rgba(245, 158, 11, 0.14);
  }
}

:root[data-theme='dark'] .rn-pill {
  &.is-latest {
    color: #4ade80;
    background: rgba(74, 222, 128, 0.16);
  }
  &.is-pre {
    color: #fbbf24;
    background: rgba(251, 191, 36, 0.16);
  }
}

.rn-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 12px;
  color: var(--au-text-2);
  font-variant-numeric: tabular-nums;
}

.rn-meta-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

/* Reka UI Accordion 丝滑高度展开/折叠动画 */
.rn-content {
  overflow: hidden;

  &[data-state='open'] {
    animation: rnAccordionDown 0.32s cubic-bezier(0.16, 1, 0.3, 1);
  }

  &[data-state='closed'] {
    animation: rnAccordionUp 0.24s cubic-bezier(0.16, 1, 0.3, 1);
  }
}

.rn-content-inner {
  padding: 2px 16px 15px;
  border-top: 1px solid color-mix(in srgb, var(--au-border) 60%, transparent);
  padding-top: 12px;
}

.rn-detail-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-top: 12px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--au-accent);
  text-decoration: none;

  &:hover {
    text-decoration: underline;
  }
}

.rn-more-state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 12px 8px 4px;
  font-size: 12.5px;
  color: var(--au-text-2);

  .is-spin {
    animation: auSpin 0.9s linear infinite;
  }

  &.is-err {
    color: #ef4444;
  }
}

.rn-inline-retry {
  border: none;
  background: transparent;
  color: var(--au-accent);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;

  &:hover {
    text-decoration: underline;
  }
}

@keyframes rnAccordionDown {
  from {
    height: 0;
    opacity: 0;
  }
  to {
    height: var(--reka-accordion-content-height);
    opacity: 1;
  }
}

@keyframes rnAccordionUp {
  from {
    height: var(--reka-accordion-content-height);
    opacity: 1;
  }
  to {
    height: 0;
    opacity: 0;
  }
}
</style>
