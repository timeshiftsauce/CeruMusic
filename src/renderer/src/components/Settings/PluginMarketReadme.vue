<template>
  <section class="readme-pane" tabindex="0" aria-label="插件说明">
    <h4 class="column-label"><t-icon name="file" />插件说明 <small>README</small></h4>
    <Transition name="market-content" mode="out-in">
      <div v-if="html" class="market-markdown" @error.capture="fallbackImage" v-html="html" />
      <div v-else-if="error" class="readme-state" role="status">
        <p>暂时无法读取 README。</p>
        <button @click="load">重试</button> ·
        <a :href="source" target="_blank" rel="noopener noreferrer">在仓库中查看</a>
      </div>
      <PluginMarketSkeleton v-else kind="readme" label="正在读取插件说明" />
    </Transition>
  </section>
</template>
<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import PluginMarketSkeleton from './PluginMarketSkeleton.vue'
import { marketImageRoutes } from './marketImageRoutes'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import type { MarketEntry } from '@common/pluginMarket'
import { desktopBridge } from '@renderer/services/desktopBridge'
const props = defineProps<{ entry: MarketEntry; nodeId?: string | null }>()
const html = ref(''),
  error = ref(false)
const folder = computed(
  () => 'plugins/v' + props.entry.apiVersion + '/' + encodeURIComponent(props.entry.id) + '/'
)
const source = computed(
  () =>
    'https://github.com/CeruMusic/CeruMusic-Plugin-Template/blob/main/' + folder.value + 'README.md'
)
let sequence = 0
function fallbackImage(event: Event) {
  const img = event.target
  if (!(img instanceof HTMLImageElement) || !img.dataset.original) return
  const routes = marketImageRoutes(img.dataset.original, props.nodeId)
  const next = routes[routes.indexOf(img.src) + 1]
  if (next && next !== img.src) {
    img.src = next
    return
  }
  const link = document.createElement('a')
  link.href = img.dataset.original
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.textContent = img.alt || '查看原图'
  img.replaceWith(link)
}
function webLink(value: string | null, base: string) {
  if (!value) return
  try {
    const url = new URL(value, base)
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password)
      return url.href
  } catch {}
  return undefined
}
async function load() {
  const request = ++sequence,
    { id, apiVersion, sha256 } = props.entry
  html.value = ''
  error.value = false
  try {
    const md = await desktopBridge.api.plugins.marketReadme({ id, apiVersion, sha256 })
    if (request !== sequence) return
    const fragment = DOMPurify.sanitize(marked.parse(md, { async: false }), {
      RETURN_DOM_FRAGMENT: true,
      ALLOWED_TAGS: [
        'p',
        'br',
        'h1',
        'h2',
        'h3',
        'h4',
        'h5',
        'h6',
        'ul',
        'ol',
        'li',
        'strong',
        'em',
        'del',
        'code',
        'pre',
        'blockquote',
        'hr',
        'a',
        'img',
        'table',
        'thead',
        'tbody',
        'tr',
        'th',
        'td',
        'details',
        'summary',
        'kbd'
      ],
      ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'start'],
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false
    })
    for (const link of fragment.querySelectorAll('a')) {
      const url = webLink(link.getAttribute('href'), source.value)
      if (!url) {
        link.replaceWith(...link.childNodes)
        continue
      }
      link.href = url
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
    }
    const assets =
      'https://raw.githubusercontent.com/CeruMusic/CeruMusic-Plugin-Template/main/' + folder.value
    for (const img of fragment.querySelectorAll('img')) {
      const url = webLink(img.getAttribute('src'), assets)
      if (!url?.startsWith('https://')) {
        img.replaceWith(img.alt)
        continue
      }
      img.dataset.original = url
      img.src = marketImageRoutes(url, props.nodeId)[0]
      img.loading = 'lazy'
      img.referrerPolicy = 'no-referrer'
    }
    const body = document.createElement('div')
    body.append(fragment)
    html.value = body.innerHTML
  } catch {
    if (request === sequence) error.value = true
  }
}
watch(() => [props.entry.id, props.entry.apiVersion, props.entry.sha256], load, { immediate: true })
onBeforeUnmount(() => {
  sequence++
})
</script>
<style scoped>
.readme-pane {
  min-width: 0;
  min-height: 0;
  padding: 20px clamp(16px, 2.4vw, 32px);
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--td-scrollbar-color) transparent;
}
.column-label {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0 0 18px;
  font-weight: 600;
  font-size: 14px;
  color: var(--td-text-color-primary);
}
.column-label small {
  font-size: 10px;
  letter-spacing: 0.09em;
  font-weight: 500;
  margin-left: auto;
  color: var(--td-text-color-secondary);
}
.market-markdown {
  font-size: 14px;
  line-height: 1.8;
  color: var(--td-text-color-primary);
  overflow-wrap: anywhere;
}
.market-markdown :deep(h1),
.market-markdown :deep(h2),
.market-markdown :deep(h3) {
  line-height: 1.42;
  margin: 1.3em 0 0.45em;
  font-weight: 650;
}
.market-markdown :deep(h1) {
  font-size: 23px;
}
.market-markdown :deep(h2) {
  font-size: 18px;
}
.market-markdown :deep(h3) {
  font-size: 16px;
}
.market-markdown :deep(> :first-child) {
  margin-top: 0;
}
.market-markdown :deep(p) {
  margin: 0.6em 0;
}
.market-markdown :deep(ul),
.market-markdown :deep(ol) {
  padding-left: 1.5em;
  margin: 0.6em 0;
}
.market-markdown :deep(pre),
.market-markdown :deep(blockquote) {
  margin: 12px 0;
  border-radius: 7px;
  padding: 9px 12px;
  background: var(--td-bg-color-secondarycontainer);
  overflow: auto;
}
.market-markdown :deep(code),
.market-markdown :deep(kbd) {
  font-size: 0.88em;
  padding: 0.12em 0.35em;
  background: var(--td-bg-color-secondarycontainer);
  border-radius: 4px;
}
.market-markdown :deep(img) {
  max-width: 100%;
  height: auto;
  border-radius: 7px;
}
.market-markdown :deep(table) {
  border-collapse: collapse;
  display: block;
  overflow: auto;
}
.market-markdown :deep(th),
.market-markdown :deep(td) {
  padding: 4px 8px;
  border: 1px solid var(--td-component-border);
}
.market-markdown :deep(a),
.readme-state a,
.readme-state button {
  color: var(--td-brand-color);
}
.readme-state button {
  background: transparent;
  border: 0;
  cursor: pointer;
  font: inherit;
}
</style>
