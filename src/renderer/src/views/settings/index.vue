<script setup lang="ts">
import { ref, reactive, computed, nextTick, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRoute } from 'vue-router'
import { gsap } from 'gsap'
import PluginPage from '@renderer/components/PluginPage.vue'
import { activePluginContributions, isPluginPageVisible } from '@renderer/services/pluginState'
import { updatablePluginCount } from '@renderer/services/pluginMarketUpdates'

import type { DropdownMenuProps, DropdownOption } from 'naive-ui'
import TitleBarControls from '@renderer/components/TitleBarControls.vue'
import {
  PaletteIcon,
  ApiIcon,
  PlayCircleIcon,
  KeyboardIcon,
  TreeRoundDotIcon,
  MusicIcon,
  SaveIcon,
  InternetIcon,
  InfoCircleIcon,
  SystemSettingIcon,
  ChevronDownIcon
} from 'tdesign-icons-vue-next'
import AppearanceSection from './sections/AppearanceSection.vue'
import AISection from './sections/AISection.vue'
import PlaybackSection from './sections/PlaybackSection.vue'
import LyricsSection from './sections/LyricsSection.vue'
import SystemSection from './sections/SystemSection.vue'
import HotkeySection from './sections/HotkeySection.vue'
import PluginSection from './sections/PluginSection.vue'
import MusicSourceSection from './sections/MusicSourceSection.vue'
import StorageSection from './sections/StorageSection.vue'
import NetworkSection from './sections/NetworkSection.vue'
import AboutSection from './sections/AboutSection.vue'
import SettingsSearch from '@renderer/components/SettingsSearch.vue'
import { searchItems, type SearchItem } from './searchIndex'
import {
  settingsCategories,
  settingsGroups,
  resolveSettingsCategory,
  type SettingsCategoryKey
} from './categories'

const activeCategory = ref<SettingsCategoryKey>('appearance')
const selectedExtension = ref('')
const navDirection = ref<'down' | 'up'>('down')

const settingsRootRef = ref<HTMLElement | null>(null)
const sidebarNavRef = ref<HTMLElement | null>(null)
const contentPanelRef = ref<HTMLElement>()
const sectionContainerRef = ref<HTMLElement | null>(null)

const scrollPositions: Record<string, number> = {}
let pendingRestoreKey = ''

const gliderState = reactive({
  top: 0,
  height: 40,
  visible: false,
  ready: false
})

const extensionPages = computed(() =>
  activePluginContributions.value
    .flatMap(({ pluginId, descriptor }) =>
      descriptor.runtime === 3
        ? descriptor.pages
            .filter((page: any) => page.mount === 'settings' && isPluginPageVisible(page))
            .map((page: any) => ({
              ...page,
              pluginId,
              key: JSON.stringify([pluginId, page.id]),
              pluginName: descriptor.name
            }))
        : []
    )
    .sort((left, right) => (left.order ?? 0) - (right.order ?? 0) || left.key.localeCompare(right.key))
)

const extension = computed(() =>
  extensionPages.value.find((page) => page.key === selectedExtension.value)
)

watch(extensionPages, (pages) => {
  if (selectedExtension.value && !pages.some((page) => page.key === selectedExtension.value)) {
    selectedExtension.value = ''
  }
  void nextTick().then(() => updateSidebarGlider(false))
})

const route = useRoute()

const categoryIcons = {
  appearance: PaletteIcon,
  playlist: PlayCircleIcon,
  lyrics: MusicIcon,
  hotkeys: KeyboardIcon,
  music: MusicIcon,
  plugins: TreeRoundDotIcon,
  ai: ApiIcon,
  storage: SaveIcon,
  network: InternetIcon,
  system: SystemSettingIcon,
  about: InfoCircleIcon
}

const navigationGroups = settingsGroups.map((group) => ({
  ...group,
  categories: settingsCategories.filter((category) => category.group === group.key)
}))

const sectionComponents = {
  appearance: AppearanceSection,
  ai: AISection,
  playlist: PlaybackSection,
  lyrics: LyricsSection,
  system: SystemSection,
  hotkeys: HotkeySection,
  plugins: PluginSection,
  music: MusicSourceSection,
  storage: StorageSection,
  network: NetworkSection,
  about: AboutSection
}

const currentCategory = computed(
  () => settingsCategories.find((item) => item.key === activeCategory.value) || settingsCategories[0]
)
const currentComponent = computed(() => sectionComponents[activeCategory.value])
const activeViewKey = computed(() =>
  extension.value ? `ext:${extension.value.key}` : `cat:${activeCategory.value}`
)

const sectionTransitionName = computed(() =>
  navDirection.value === 'down' ? 'settings-view-down' : 'settings-view-up'
)
const headingTransitionName = computed(() =>
  navDirection.value === 'down' ? 'settings-head-down' : 'settings-head-up'
)

const sectionLinks = computed(() =>
  searchItems.filter(
    (item) =>
      item.category === activeCategory.value &&
      (item.id !== 'appearance-mac-status-lyric' ||
        /mac/i.test(navigator.platform || navigator.userAgent))
  )
)

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function getOrderedNavKeys(): string[] {
  return [
    ...settingsCategories.map((c) => `cat:${c.key}`),
    ...extensionPages.value.map((p) => `ext:${p.key}`)
  ]
}

function updateNavDirection(prevKey: string, nextKey: string) {
  const ordered = getOrderedNavKeys()
  const prevIdx = ordered.indexOf(prevKey)
  const nextIdx = ordered.indexOf(nextKey)
  if (prevIdx !== -1 && nextIdx !== -1) {
    navDirection.value = nextIdx >= prevIdx ? 'down' : 'up'
  } else {
    navDirection.value = 'down'
  }
}

let gliderReadyUnlocked = false

function updateSidebarGlider(immediate = false) {
  const nav = sidebarNavRef.value
  if (!nav) return
  const activeBtn = nav.querySelector<HTMLElement>('.nav-item.active')
  if (!activeBtn) {
    gliderState.visible = false
    return
  }
  const navRect = nav.getBoundingClientRect()
  const btnRect = activeBtn.getBoundingClientRect()
  gliderState.top = Math.round(btnRect.top - navRect.top + nav.scrollTop)
  gliderState.height = Math.round(btnRect.height)
  gliderState.visible = true
  if (immediate) {
    gliderReadyUnlocked = false
    gliderState.ready = false
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        gliderReadyUnlocked = true
        gliderState.ready = true
      })
    })
  } else if (gliderReadyUnlocked) {
    gliderState.ready = true
  }
}

function collectSectionCards(rootEl: HTMLElement): Element[] {
  if (rootEl.classList.contains('settings-section')) {
    const cards = Array.from(rootEl.children).filter(
      (el) => !el.classList.contains('setting-spacer') && el.tagName !== 'STYLE'
    )
    if (cards.length) return cards
  }
  if (rootEl.classList.contains('ap-settings-page')) {
    const blocks = Array.from(rootEl.querySelectorAll(':scope > section'))
    if (blocks.length) return blocks
  }
  if (rootEl.classList.contains('source-settings')) {
    const blocks = Array.from(
      rootEl.querySelectorAll(':scope > .source-overview > *, :scope > :not(.source-overview)')
    )
    if (blocks.length) return blocks
  }
  if (rootEl.classList.contains('plugin-section')) {
    const blocks = Array.from(
      rootEl.querySelectorAll(':scope > .plugin-view-tabs, :scope > .panel-stage')
    )
    if (blocks.length) return blocks
  }
  return [rootEl]
}

let entranceGsapCtx: gsap.Context | null = null
let sectionGsapCtx: gsap.Context | null = null
let navResizeObserver: ResizeObserver | null = null

function animateSectionCards(targetEl: Element) {
  if (prefersReducedMotion()) return
  const htmlEl = targetEl as HTMLElement
  const cards = collectSectionCards(htmlEl)
  if (!cards.length) return

  const offsetY = navDirection.value === 'down' ? 14 : -14
  sectionGsapCtx?.revert()
  sectionGsapCtx = gsap.context(() => {
    gsap.fromTo(
      cards,
      {
        autoAlpha: 0,
        y: offsetY,
        scale: 0.992
      },
      {
        autoAlpha: 1,
        y: 0,
        scale: 1,
        duration: 0.38,
        stagger: 0.042,
        ease: 'expo.out',
        overwrite: 'auto',
        clearProps: 'transform,opacity,visibility'
      }
    )
  }, htmlEl)
}

function onSectionEnter(el: Element) {
  if (pendingRestoreKey && contentPanelRef.value) {
    contentPanelRef.value.scrollTop = scrollPositions[pendingRestoreKey] || 0
    pendingRestoreKey = ''
  }
  animateSectionCards(el)
}

let navigationVersion = 0
let scrollTimer: ReturnType<typeof setTimeout> | undefined
let highlightTimer: ReturnType<typeof setTimeout> | undefined
let highlightedElement: HTMLElement | undefined

function cancelPendingScroll() {
  clearTimeout(scrollTimer)
  clearTimeout(highlightTimer)
  highlightedElement?.classList.remove('highlight-flash')
  highlightedElement = undefined
}

const switchCategory = async (categoryKey: string) => {
  const key = resolveSettingsCategory(categoryKey)
  if (!key) return
  if (!selectedExtension.value && activeCategory.value === key) return

  const prevViewKey = activeViewKey.value
  const nextViewKey = `cat:${key}`
  updateNavDirection(prevViewKey, nextViewKey)

  cancelPendingScroll()
  ++navigationVersion
  if (contentPanelRef.value) {
    scrollPositions[prevViewKey] = contentPanelRef.value.scrollTop
  }
  pendingRestoreKey = nextViewKey
  selectedExtension.value = ''
  activeCategory.value = key
  await nextTick()
  updateSidebarGlider(false)
}

const selectExtensionPage = async (extKey: string) => {
  if (selectedExtension.value === extKey) return
  const prevViewKey = activeViewKey.value
  const nextViewKey = `ext:${extKey}`
  updateNavDirection(prevViewKey, nextViewKey)

  cancelPendingScroll()
  ++navigationVersion
  if (contentPanelRef.value) {
    scrollPositions[prevViewKey] = contentPanelRef.value.scrollTop
  }
  pendingRestoreKey = nextViewKey
  selectedExtension.value = extKey
  await nextTick()
  updateSidebarGlider(false)
}

const sectionDropdownOptions = computed<DropdownOption[]>(() =>
  sectionLinks.value.map((item) => ({ label: item.title, key: item.id }))
)
const sectionMenuProps: DropdownMenuProps = () => ({
  style: 'max-height: 320px; overflow-y: auto'
})

function handleSectionSelect(key: string | number) {
  scrollToSection(String(key))
}

function scrollToSection(sectionId?: string) {
  cancelPendingScroll()
  if (!sectionId) return
  const version = navigationVersion
  let attempts = 0
  const tryScroll = () => {
    if (version !== navigationVersion) return
    const panel = contentPanelRef.value
    const element = document.getElementById(sectionId)
    if (element && panel?.contains(element)) {
      const reducedMotion = prefersReducedMotion()
      panel.scrollTo({
        top:
          panel.scrollTop +
          element.getBoundingClientRect().top -
          panel.getBoundingClientRect().top -
          16,
        behavior: reducedMotion ? 'auto' : 'smooth'
      })
      element.classList.add('highlight-flash')
      highlightedElement = element
      highlightTimer = setTimeout(() => element.classList.remove('highlight-flash'), 2000)
    } else if (++attempts < 20) {
      scrollTimer = setTimeout(tryScroll, 100)
    }
  }
  tryScroll()
}

watch(
  () => route.query,
  async (query) => {
    const section = typeof query.section === 'string' ? query.section : ''
    const category = resolveSettingsCategory(String(query.category || ''), section)
    if (category) await switchCategory(category)
    if (section) {
      await nextTick()
      scrollToSection(section)
    }
  },
  { immediate: true, deep: true }
)

const handleSearchSelect = async (item: SearchItem) => {
  await switchCategory(item.category)
  await nextTick()
  scrollToSection(item.id)
}

onMounted(() => {
  updateSidebarGlider(true)

  if (sidebarNavRef.value && typeof ResizeObserver !== 'undefined') {
    navResizeObserver = new ResizeObserver(() => updateSidebarGlider(false))
    navResizeObserver.observe(sidebarNavRef.value)
  }

  // 整个设置页首次进场：侧栏作为整体稳重浮现（避免逐项错位抖动与激活块脱节），右侧标题与卡片轻盈展开
  if (settingsRootRef.value && !prefersReducedMotion()) {
    entranceGsapCtx = gsap.context(() => {
      gsap.from('.sidebar', {
        opacity: 0,
        x: -6,
        duration: 0.26,
        ease: 'power2.out',
        clearProps: 'transform,opacity'
      })

      gsap.from('.page-heading', {
        autoAlpha: 0,
        y: 8,
        duration: 0.34,
        ease: 'expo.out',
        clearProps: 'transform,opacity,visibility'
      })
    }, settingsRootRef.value)

    const initialSectionEl = sectionContainerRef.value?.firstElementChild
    if (initialSectionEl) {
      animateSectionCards(initialSectionEl)
    }
  }
})

onBeforeUnmount(() => {
  cancelPendingScroll()
  navResizeObserver?.disconnect()
  entranceGsapCtx?.revert()
  sectionGsapCtx?.revert()
})
</script>

<template>
  <div ref="settingsRootRef" class="main-container">
    <div class="header" data-app-titlebar>
      <TitleBarControls title="设置" :show-back="true" :show-account="false">
        <template #extra>
          <SettingsSearch @select="handleSearchSelect" />
        </template>
      </TitleBarControls>
    </div>

    <div class="settings-layout">
      <aside class="sidebar">
        <div class="sidebar-heading">偏好设置</div>
        <nav ref="sidebarNavRef" class="sidebar-nav" aria-label="设置分类">
          <!-- Apple 风格悬浮跟随高亮滑块 -->
          <div
            class="nav-active-glider"
            :class="{ 'is-visible': gliderState.visible, 'is-ready': gliderState.ready }"
            :style="{
              transform: `translate3d(0, ${gliderState.top}px, 0)`,
              height: `${gliderState.height}px`
            }"
            aria-hidden="true"
          ></div>

          <div v-for="group in navigationGroups" :key="group.key" class="nav-group">
            <div class="nav-group-label">{{ group.label }}</div>
            <button
              v-for="category in group.categories"
              :id="`settings-nav-${category.key}`"
              :key="category.key"
              type="button"
              class="nav-item"
              :class="{ active: !extension && activeCategory === category.key }"
              :aria-current="!extension && activeCategory === category.key ? 'page' : undefined"
              :title="category.description"
              @click="switchCategory(category.key)"
            >
              <component :is="categoryIcons[category.key]" class="nav-icon" aria-hidden="true" />
              <span>{{ category.label }}</span>
              <span
                v-if="category.key === 'plugins' && updatablePluginCount > 0"
                class="nav-update-badge"
                :title="`${updatablePluginCount} 个插件可更新`"
                >{{ updatablePluginCount }}</span
              >
              <Transition name="dot-pop">
                <span
                  v-if="
                    !(category.key === 'plugins' && updatablePluginCount > 0) &&
                    !extension &&
                    activeCategory === category.key
                  "
                  class="active-dot"
                  aria-hidden="true"
                ></span>
              </Transition>
            </button>
          </div>

          <div v-if="extensionPages.length" class="nav-group">
            <div class="nav-group-label">插件页面</div>
            <button
              v-for="page in extensionPages"
              :key="page.key"
              type="button"
              class="nav-item"
              :class="{ active: extension?.key === page.key }"
              :title="page.pluginName"
              @click="selectExtensionPage(page.key)"
            >
              <span>{{ page.title }}</span>
              <Transition name="dot-pop">
                <span
                  v-if="extension?.key === page.key"
                  class="active-dot"
                  aria-hidden="true"
                ></span>
              </Transition>
            </button>
          </div>
        </nav>
      </aside>

      <main class="content-panel" aria-label="设置内容">
        <div class="page-heading">
          <PluginSlot name="settings.sections" />

          <Transition :name="headingTransitionName" mode="out-in">
            <div :key="activeViewKey" class="page-heading-copy">
              <h1>{{ extension?.title ?? currentCategory.label }}</h1>
              <p>
                {{
                  extension
                    ? extension.pluginName === extension.title
                      ? '管理插件账号与功能'
                      : extension.pluginName
                    : currentCategory.description
                }}
              </p>
            </div>
          </Transition>

          <Transition name="jump-fade">
            <n-dropdown
              v-if="!extension && sectionLinks.length > 1 && activeCategory !== 'plugins'"
              :key="activeCategory"
              trigger="click"
              placement="bottom-end"
              :options="sectionDropdownOptions"
              :menu-props="sectionMenuProps"
              @select="handleSectionSelect"
            >
              <n-button class="section-jump" secondary icon-placement="right">
                本页目录
                <template #icon><ChevronDownIcon aria-hidden="true" /></template>
              </n-button>
            </n-dropdown>
          </Transition>
        </div>

        <div
          ref="contentPanelRef"
          class="panel-content"
          :class="{ 'panel-content-contained': !extension && activeCategory === 'plugins' }"
        >
          <div
            ref="sectionContainerRef"
            class="section-container"
            :class="{ 'section-container-wide': !extension && activeCategory === 'plugins' }"
          >
            <Transition :name="sectionTransitionName" mode="out-in" @enter="onSectionEnter">
              <PluginPage
                v-if="extension"
                :key="`ext-${extension.key}`"
                :plugin-id="extension.pluginId"
                :page-id="extension.id"
              />
              <KeepAlive v-else>
                <component
                  :is="currentComponent"
                  :key="activeCategory"
                  @switch-category="switchCategory"
                  @open-extension="selectExtensionPage"
                />
              </KeepAlive>
            </Transition>
          </div>
        </div>
      </main>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.main-container {
  height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--settings-text-primary);
  background: var(--settings-main-bg);
}
.header {
  -webkit-app-region: drag;
  display: flex;
  align-items: center;
  padding: 1.5rem;
  flex-shrink: 0;
  background: var(--settings-header-bg);
  border-bottom: 1px solid var(--settings-group-border);
  z-index: 1000;
}
.settings-layout {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.sidebar {
  width: 236px;
  box-sizing: border-box;
  flex-shrink: 0;
  overflow-y: auto;
  padding: 26px 14px;
  background: var(--settings-sidebar-bg);
  border-right: 1px solid var(--settings-group-border);
}
.sidebar-heading {
  padding: 2px 12px 20px;
  color: var(--settings-text-secondary);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.sidebar-nav {
  position: relative;
}
/* Apple 悬浮滑动激活背景块 */
.nav-active-glider {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  border-radius: 10px;
  pointer-events: none;
  z-index: 0;
  opacity: 0;
  border: 1px solid color-mix(in srgb, var(--td-brand-color) 18%, transparent);
  background: color-mix(in srgb, var(--td-brand-color) 11%, transparent);
  box-shadow: 0 2px 10px color-mix(in srgb, var(--td-brand-color) 10%, transparent);

  &.is-visible {
    opacity: 1;
  }

  &.is-ready {
    transition:
      transform 0.34s cubic-bezier(0.22, 1, 0.36, 1),
      height 0.24s cubic-bezier(0.22, 1, 0.36, 1),
      opacity 0.2s ease;
  }
}
.nav-group {
  position: relative;
  z-index: 1;
}
.nav-group + .nav-group {
  margin-top: 20px;
}
.nav-group-label {
  padding: 0 12px 8px;
  color: var(--settings-text-secondary);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}
.nav-item {
  position: relative;
  z-index: 1;
  appearance: none;
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  min-height: 40px;
  padding: 9px 12px;
  margin: 3px 0;
  border: 1px solid transparent;
  border-radius: 10px;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  text-align: left;
  color: var(--settings-nav-label-color);
  background: transparent;
  cursor: pointer;
  transition:
    background-color 0.18s ease,
    color 0.2s ease,
    transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);

  &:hover:not(.active) {
    background: var(--settings-nav-hover-bg);
    transform: translateX(2px);
  }

  &:active {
    transform: scale(0.98);
  }

  &.active {
    color: var(--td-brand-color);
    font-weight: 650;
  }
}
.nav-icon {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  opacity: 0.78;
  transition:
    opacity 0.2s ease,
    transform 0.28s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.nav-item.active .nav-icon {
  opacity: 1;
  transform: scale(1.08);
}
.active-dot {
  margin-left: auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.nav-update-badge {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  background: var(--td-brand-color);
  color: var(--td-text-color-anti, #fff);
}
.content-panel {
  min-width: 0;
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--settings-main-bg);
}
.page-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  flex-shrink: 0;
  padding: 32px max(40px, calc((100% - 960px) / 2)) 20px;
}
.page-heading-copy {
  min-width: 0;
}
h1 {
  margin: 0;
  color: var(--settings-text-primary);
  font-size: 27px;
  line-height: 1.25;
  font-weight: 700;
  letter-spacing: -0.035em;
}
.page-heading p {
  margin: 8px 0 0;
  font-size: 13px;
  line-height: 1.55;
  color: var(--settings-text-secondary);
}
.section-jump {
  flex-shrink: 0;
}
.panel-content {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 4px 40px 40px;
  scrollbar-gutter: stable both-edges;
}
.section-container {
  min-width: 0;
  max-width: 960px;
  margin: 0 auto;
}
.panel-content.panel-content-contained {
  overflow: hidden;
  display: flex;
  flex-direction: column;
  padding-top: 4px;
  scrollbar-gutter: auto;
}
.section-container-wide {
  width: 100%;
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.sidebar,
.panel-content {
  scrollbar-width: thin;
  scrollbar-color: var(--settings-group-border) transparent;
}
button:focus-visible {
  outline: 2px solid var(--td-brand-color);
  outline-offset: 2px;
}
// 统一设置页一级卡片质感与柔和悬停反馈
.section-container :deep(.settings-section > .setting-group),
.section-container :deep(.settings-section > .setting-card) {
  border: 1px solid color-mix(in srgb, var(--settings-group-border) 65%, transparent);
  border-radius: 12px;
  box-shadow: none;
  background: var(--settings-group-bg);
  transition:
    border-color 0.22s ease,
    box-shadow 0.24s cubic-bezier(0.16, 1, 0.3, 1);

  &:hover {
    border-color: color-mix(in srgb, var(--td-brand-color) 24%, var(--settings-group-border));
  }
}
.section-container :deep(.settings-section > .setting-group) {
  padding: 24px;
  margin-bottom: 16px;
}
.section-container :deep(.settings-section > .setting-card > .t-card__header) {
  padding: 20px 24px 0;
  border: 0;
}
.section-container :deep(.settings-section > .setting-card > .t-card__body) {
  padding: 20px 24px 24px;
}
.section-container :deep(.settings-section > .setting-card .t-card__title) {
  font-size: 16px;
  font-weight: 600;
}
.section-container :deep(.setting-spacer) {
  height: 16px;
}
.section-container :deep(.settings-section > .setting-group > h3) {
  font-size: 16px;
  line-height: 1.5;
  margin: 0 0 18px;
}
.section-container :deep(.setting-item) {
  gap: 20px;
}
.section-container :deep(.setting-item > .item-info) {
  min-width: 0;
}
.section-container :deep(.setting-item > .t-switch) {
  flex-shrink: 0;
}
.section-container :deep(.item-desc) {
  line-height: 1.6;
}
.section-container :deep([id]) {
  scroll-margin-top: 16px;
}
:deep(.highlight-flash) {
  outline: 2px solid var(--td-brand-color);
  outline-offset: 3px;
  animation: highlightPulse 1.4s cubic-bezier(0.16, 1, 0.3, 1);
}

/* ==================== 设置子页面与标题方向性切换过渡 ==================== */
.settings-view-down-enter-active,
.settings-view-up-enter-active {
  transition:
    opacity 0.26s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
}
.settings-view-down-leave-active,
.settings-view-up-leave-active {
  transition:
    opacity 0.13s cubic-bezier(0.4, 0, 1, 1),
    transform 0.14s cubic-bezier(0.4, 0, 1, 1);
  pointer-events: none;
}
.settings-view-down-enter-from {
  opacity: 0;
  transform: translateY(14px);
}
.settings-view-down-leave-to {
  opacity: 0;
  transform: translateY(-10px);
}
.settings-view-up-enter-from {
  opacity: 0;
  transform: translateY(-14px);
}
.settings-view-up-leave-to {
  opacity: 0;
  transform: translateY(10px);
}

/* 页面大标题与副标题联动滑移 */
.settings-head-down-enter-active,
.settings-head-up-enter-active {
  transition:
    opacity 0.24s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.28s cubic-bezier(0.16, 1, 0.3, 1);
}
.settings-head-down-leave-active,
.settings-head-up-leave-active {
  transition:
    opacity 0.12s ease-in,
    transform 0.12s ease-in;
}
.settings-head-down-enter-from {
  opacity: 0;
  transform: translateY(8px);
}
.settings-head-down-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}
.settings-head-up-enter-from {
  opacity: 0;
  transform: translateY(-8px);
}
.settings-head-up-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

/* 激活圆点与目录按钮过渡 */
.dot-pop-enter-active {
  transition:
    opacity 0.2s ease,
    transform 0.28s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.dot-pop-leave-active {
  transition:
    opacity 0.12s ease,
    transform 0.12s ease;
}
.dot-pop-enter-from,
.dot-pop-leave-to {
  opacity: 0;
  transform: scale(0);
}

.jump-fade-enter-active,
.jump-fade-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}
.jump-fade-enter-from,
.jump-fade-leave-to {
  opacity: 0;
  transform: translateY(4px) scale(0.96);
}

@keyframes highlightPulse {
  0% {
    box-shadow: 0 0 0 0 color-mix(in srgb, var(--td-brand-color) 42%, transparent);
  }
  70% {
    box-shadow: 0 0 0 10px transparent;
  }
  100% {
    box-shadow: 0 0 0 0 transparent;
  }
}

@media (max-width: 1100px) {
  .sidebar {
    width: 190px;
    padding: 20px 8px;
  }
  .page-heading {
    padding: 24px 24px 18px;
  }
  .panel-content {
    padding: 20px 24px 32px;
  }
}
@media (max-width: 760px) {
  .settings-layout {
    flex-direction: column;
  }
  .sidebar {
    width: auto;
    padding: 8px 12px;
    border-right: 0;
    border-bottom: 1px solid var(--settings-group-border);
    overflow-x: auto;
    flex-shrink: 0;
  }
  .sidebar-heading,
  .nav-group-label,
  .nav-active-glider {
    display: none;
  }
  .sidebar-nav,
  .nav-group {
    display: flex;
    gap: 4px;
  }
  .nav-group + .nav-group {
    margin: 0;
    padding-left: 8px;
    border-left: 1px solid var(--settings-group-border);
  }
  .nav-item {
    width: auto;
    white-space: nowrap;
    min-height: 38px;
  }
  .nav-item.active {
    border-color: color-mix(in srgb, var(--td-brand-color) 16%, transparent);
    background: color-mix(in srgb, var(--td-brand-color) 10%, transparent);
  }
  .active-dot {
    display: none;
  }
  .page-heading {
    padding: 18px 18px 14px;
  }
  h1 {
    font-size: 22px;
  }
  .panel-content {
    padding: 16px 16px 28px;
  }
  .panel-content-contained {
    padding-inline: 18px;
  }
  .section-container :deep(.settings-section > .setting-group) {
    padding: 18px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .nav-item,
  .nav-icon,
  .nav-active-glider,
  .settings-view-down-enter-active,
  .settings-view-down-leave-active,
  .settings-view-up-enter-active,
  .settings-view-up-leave-active,
  .settings-head-down-enter-active,
  .settings-head-down-leave-active,
  .settings-head-up-enter-active,
  .settings-head-up-leave-active {
    transition: none !important;
  }
}
</style>
