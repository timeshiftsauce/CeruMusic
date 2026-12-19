<template>
  <div ref="parking" hidden inert />
  <Teleport v-for="item in pages" :key="item.key" :to="item.element">
    <PluginPage :plugin-id="item.pluginId" :page-id="item.pageId" />
  </Teleport>
</template>
<script setup lang="ts">
import { computed, markRaw, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import PluginPage from './PluginPage.vue'
import { activePluginContributions, isPluginPageVisible } from '@renderer/services/pluginState'

function movePage(parent: HTMLElement, page: HTMLElement) {
  // Electron 45 implements the state-preserving move before TypeScript's DOM definitions.
  const container = parent as HTMLElement & { moveBefore(node: Node, reference: Node | null): void }
  container.moveBefore(page, null)
}
type Page = { key: string; pluginId: string; pageId: string; element: HTMLDivElement }
const route = useRoute()
const parking = ref<HTMLDivElement>()
const pages = shallowRef<Page[]>([])
const active = computed(() => {
  if (route.name !== 'plugin-page') return
  const pluginId = String(route.params.pluginId), pageId = String(route.params.pageId)
  return { key: JSON.stringify([pluginId, pageId]), pluginId, pageId }
})
const available = computed(() => new Set(activePluginContributions.value.flatMap(plugin =>
  plugin.descriptor.pages.filter(isPluginPageVisible).map(page => JSON.stringify([plugin.pluginId, page.id])))))
let observer: MutationObserver | undefined
function place() {
  const outlet = document.getElementById('plugin-route-outlet')
  const page = pages.value.find(item => item.key === active.value?.key)
  if (outlet?.isConnected && page) {
    if (page.element.parentNode !== outlet) movePage(outlet, page.element)
    observer?.disconnect()
  }
}
watch([active, parking, available], ([selected, park, allowed]) => {
  observer?.disconnect()
  if (!park) return
  for (const page of pages.value) {
    if (page.key !== selected?.key && page.element.parentNode !== park) movePage(park, page.element)
  }
  const kept = pages.value.filter(page => allowed.has(page.key))
  if (selected && allowed.has(selected.key)) {
    const current = kept.find(item => item.key === selected.key)
    if (current) kept.splice(kept.indexOf(current), 1)
    const page = current ?? { ...selected, element: markRaw(document.createElement('div')) }
    if (!current) {
      page.element.style.width = '100%'
      page.element.style.height = '100%'
      page.element.style.minWidth = '0'
      park.append(page.element)
    }
    kept.push(page)
  }
  const recent = kept.slice(-4)
  for (const old of pages.value) if (!recent.includes(old)) old.element.remove()
  pages.value = recent
  if (selected && allowed.has(selected.key)) {
    observer = new MutationObserver(place)
    observer.observe(document.getElementById('app')!, { childList: true, subtree: true })
    void nextTick(place)
  }
}, { flush: 'sync', immediate: true })
onBeforeUnmount(() => {
  observer?.disconnect()
  for (const page of pages.value) page.element.remove()
})
</script>
