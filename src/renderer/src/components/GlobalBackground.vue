<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useSettingsStore } from '@renderer/store/Settings'
import { desktopBridge } from '@renderer/services/desktopBridge'
import { storeToRefs } from 'pinia'

const route = useRoute()
const settingsStore = useSettingsStore()
const { settings } = storeToRefs(settingsStore)

const bgSettings = computed(() => settings.value.globalBackground)
const isWelcomeRoute = computed(() => route.name === 'welcome' || route.path === '/')

const isConfigured = computed(() =>
  Boolean(bgSettings.value?.enable && bgSettings.value?.url && bgType.value !== 'none')
)
const isEnabled = computed(() => !isWelcomeRoute.value && isConfigured.value)
const bgType = computed(() => bgSettings.value?.type || 'none')
const bgUrl = computed(() => bgSettings.value?.url || '')
const bgOpacity = computed(() => bgSettings.value?.opacity ?? 0.5)
const bgBlur = computed(() => bgSettings.value?.blur ?? 10)
const sidebarBlur = computed(() => bgSettings.value?.sidebarBlur ?? 10)
const sidebarOpacity = computed(() => bgSettings.value?.sidebarOpacity ?? 0.2)
const sidebarColor = computed(() => bgSettings.value?.sidebarColor || '')
const bgBrightness = computed(() => bgSettings.value?.brightness ?? 0.8)

const videoRef = ref<HTMLVideoElement | null>(null)
const resolvedBgUrl = ref('')
let resolveSeq = 0

// With webSecurity: true, http:// dev origins cannot load file:// directly; proxy local wallpapers via ceru-local://.
watch(
  [bgUrl, isConfigured],
  async ([url, configured]) => {
    const seq = ++resolveSeq
    if (!configured || !url) {
      resolvedBgUrl.value = ''
      return
    }
    if (!url.startsWith('file:')) {
      resolvedBgUrl.value = url
      return
    }
    const invoke = desktopBridge.electron?.ipcRenderer?.invoke
    if (!invoke) {
      resolvedBgUrl.value = url
      return
    }
    try {
      const resolved = await invoke('wallpaper:resolve-url', url)
      if (seq !== resolveSeq) return
      resolvedBgUrl.value = typeof resolved === 'string' && resolved ? resolved : url
    } catch {
      if (seq === resolveSeq) resolvedBgUrl.value = url
    }
  },
  { immediate: true }
)

// Include the template ref so restored video wallpapers start after the media element mounts.
watch(
  [videoRef, resolvedBgUrl, isEnabled],
  ([video, url, enabled]) => {
    if (enabled && video && url) {
      video.load()
      video.play().catch((error) => {
        if (error.name !== 'AbortError') console.error('Video auto-play failed:', error)
      })
    }
  },
  { flush: 'post' }
)

// Theme changes only alter theme-mode/data-theme; keep wallpaper activation independent.
watch(
  [isEnabled, sidebarBlur, sidebarOpacity, sidebarColor],
  ([enabled, blur, opacity, color]) => {
    const root = document.documentElement
    root.classList.toggle('has-global-background', enabled)
    if (enabled) {
      root.style.setProperty('--wallpaper-sidebar-blur', `${blur}px`)
      root.style.setProperty('--wallpaper-sidebar-opacity', `${opacity * 100}%`)
      if (color) {
        root.style.setProperty('--wallpaper-sidebar-color', color)
      } else {
        root.style.removeProperty('--wallpaper-sidebar-color')
      }
    } else {
      root.style.removeProperty('--wallpaper-sidebar-blur')
      root.style.removeProperty('--wallpaper-sidebar-opacity')
      root.style.removeProperty('--wallpaper-sidebar-color')
    }
  },
  { immediate: true, flush: 'sync' }
)

onBeforeUnmount(() => {
  document.documentElement.classList.remove('has-global-background')
  document.documentElement.style.removeProperty('--wallpaper-sidebar-blur')
  document.documentElement.style.removeProperty('--wallpaper-sidebar-opacity')
  document.documentElement.style.removeProperty('--wallpaper-sidebar-color')
})
</script>

<template>
  <div v-if="isEnabled" class="global-background-container">
    <div
      class="global-background-media"
      :style="{
        opacity: bgOpacity,
        filter: `blur(${bgBlur}px) brightness(${bgBrightness})`
      }"
    >
      <video
        v-if="bgType === 'video' && resolvedBgUrl"
        ref="videoRef"
        :src="resolvedBgUrl"
        loop
        muted
        autoplay
        playsinline
        class="bg-video"
      ></video>
      <img
        v-else-if="resolvedBgUrl"
        class="bg-image"
        :src="resolvedBgUrl"
        alt=""
        draggable="false"
      />
    </div>
  </div>
</template>

<style scoped>
.global-background-container {
  position: fixed;
  top: 0;
  left: 0;
  right: -1px;
  bottom: -1px;
  z-index: -1;
  pointer-events: none;
  overflow: hidden;
  background-color: rgb(var(--wallpaper-page-rgb));
}

.global-background-media {
  position: absolute;
  top: -10%;
  left: -10%;
  width: 120%;
  height: 120%;
  transition: all 0.3s ease;
}

.bg-video,
.bg-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center;
}
</style>

<style>
/* Read the effective theme from the same root attribute as the theme styles, including
   follow-system changes. No JS snapshot of isDarkMode or injected style ordering. */
:root.has-global-background {
  --wallpaper-container-rgb: 255, 255, 255;
  --wallpaper-page-rgb: 243, 243, 243;
  --wallpaper-hover-rgb: 0, 0, 0;
  --td-bg-color-container: rgba(var(--wallpaper-container-rgb), 0.62) !important;
  --td-bg-color-page: transparent !important;
  --td-bg-color-secondarycontainer: rgba(var(--wallpaper-page-rgb), 0.52) !important;
  --td-bg-color-component: rgba(var(--wallpaper-container-rgb), 0.56) !important;
  --td-bg-color-component-hover: rgba(var(--wallpaper-hover-rgb), 0.07) !important;
  --td-bg-color-component-active: rgba(var(--wallpaper-hover-rgb), 0.12) !important;
  --list-content-bg: rgba(var(--wallpaper-container-rgb), 0.52) !important;
  --settings-main-bg: transparent !important;
  --settings-content-bg: transparent !important;
  --settings-header-bg: rgba(var(--wallpaper-container-rgb), 0.68) !important;
  --settings-sidebar-bg: transparent !important;
  --settings-group-bg: rgba(var(--wallpaper-container-rgb), 0.74) !important;
  --settings-source-card-bg: rgba(var(--wallpaper-container-rgb), 0.7) !important;
  --settings-nav-hover-bg: rgba(var(--wallpaper-hover-rgb), 0.07) !important;
  --settings-group-border: rgba(var(--wallpaper-hover-rgb), 0.1) !important;
}

:root.has-global-background[data-theme='dark'] {
  --wallpaper-container-rgb: 36, 36, 36;
  --wallpaper-page-rgb: 24, 24, 24;
  --wallpaper-hover-rgb: 255, 255, 255;
}

/* Keep the negative wallpaper layer inside the provider, above its own background. */
:root.has-global-background .app-provider {
  isolation: isolate;
}

:root.has-global-background .home-container .sidebar,
:root.has-global-background .settings-layout .sidebar {
  background-image: none !important;
  background-color: color-mix(
    in srgb,
    var(--wallpaper-sidebar-color, rgb(var(--wallpaper-container-rgb)))
      var(--wallpaper-sidebar-opacity, 20%),
    transparent
  ) !important;
  backdrop-filter: blur(var(--wallpaper-sidebar-blur, 10px));
}

:root.has-global-background .main-container > .header,
:root.has-global-background .settings-section > .setting-group,
:root.has-global-background .settings-section > .setting-card {
  backdrop-filter: blur(16px);
}

:root.has-global-background .t-input,
:root.has-global-background .t-textarea__inner,
:root.has-global-background .t-select .t-input,
:root.has-global-background .t-button--variant-outline,
:root.has-global-background .t-button--variant-base.t-button--theme-default {
  background-color: rgba(var(--wallpaper-container-rgb), 0.78);
}

:root.has-global-background .home-container .content {
  background-image: none !important;
}

:root.has-global-background .home-container .header,
:root.has-global-background .mainContent {
  background: transparent !important;
}

:root.has-global-background .scrollable-content {
  background: rgba(var(--wallpaper-container-rgb), 0.48) !important;
  backdrop-filter: blur(12px);
}

/* Wallpaper transparency belongs to the page, not foreground dialogs, drawers, or popups. */
:root.has-global-background .t-dialog,
:root.has-global-background .t-drawer__content-wrapper,
:root.has-global-background .t-popup__content {
  --td-bg-color-container: rgb(var(--wallpaper-container-rgb));
  --td-bg-color-page: rgb(var(--wallpaper-page-rgb));
  --td-bg-color-secondarycontainer: rgb(var(--wallpaper-page-rgb));
  --td-bg-color-component: rgba(var(--wallpaper-hover-rgb), 0.06);
  --td-bg-color-component-hover: rgba(var(--wallpaper-hover-rgb), 0.1);
  --td-bg-color-component-active: rgba(var(--wallpaper-hover-rgb), 0.14);
}

:root.has-global-background .t-dialog {
  background: var(--td-bg-color-container);
  border: 1px solid var(--td-component-stroke);
  box-shadow: 0 20px 64px rgba(0, 0, 0, 0.24);
}

:root.has-global-background .t-popup__content,
:root.has-global-background .t-drawer__content-wrapper {
  background: rgba(var(--wallpaper-container-rgb), 0.94);
  backdrop-filter: blur(20px);
}
</style>
