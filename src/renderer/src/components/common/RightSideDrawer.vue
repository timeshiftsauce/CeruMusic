<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { gsap } from 'gsap'
import {
  useRightSideDrawer,
  type RightSideDrawerId
} from '@renderer/composables/useRightSideDrawer'

const props = withDefaults(
  defineProps<{
    visible: boolean
    drawerId: RightSideDrawerId
    size?: string
    animateSize?: boolean
    reservePlayerSpace?: boolean
    zIndex?: number
    destroyOnClose?: boolean
    frosted?: boolean
    drawerClass?: string
  }>(),
  {
    size: 'min(440px, calc(100vw - 24px))',
    animateSize: false,
    reservePlayerSpace: true,
    zIndex: 1900,
    destroyOnClose: false,
    frosted: false,
    drawerClass: ''
  }
)

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
}>()

const visibleProxy = computed({
  get: () => props.visible,
  set: (val: boolean) => emit('update:visible', val)
})

const { isFullPlayImmersive } = useRightSideDrawer(props.drawerId, visibleProxy, () =>
  emit('update:visible', false)
)

const panelRef = ref<HTMLElement | null>(null)
const mountedOnce = ref(props.visible)
const shouldRender = ref(props.visible || !props.destroyOnClose)
const isRestingClosed = ref(!props.visible)
let hasPositionInit = false

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

function close(): void {
  if (props.visible) {
    emit('update:visible', false)
  }
}

function animateOpen(): void {
  const el = panelRef.value
  if (!el) return

  gsap.killTweensOf(el)
  isRestingClosed.value = false

  if (reducedMotion()) {
    hasPositionInit = true
    gsap.set(el, { xPercent: 0 })
    return
  }

  // Only start from 100% if panel wasn't already mid-flight; if interrupted mid-close, reverse seamlessly from current xPercent!
  if (!hasPositionInit) {
    gsap.set(el, { x: 0, xPercent: 100 })
    hasPositionInit = true
  }

  const currentX = Number(gsap.getProperty(el, 'xPercent')) || 0
  const startX = currentX <= 0.5 && isRestingClosed.value ? 100 : currentX
  if (startX >= 99.5) {
    gsap.set(el, { x: 0, xPercent: 100 })
  }

  // Strictly monotonic power3.out — zero overshoot, zero bounce past right: 0
  const distanceRatio = Math.max(0.35, Math.min(1, (Number(gsap.getProperty(el, 'xPercent')) || 100) / 100))
  gsap.to(el, {
    x: 0,
    xPercent: 0,
    duration: 0.28 * distanceRatio,
    ease: 'power3.out',
    overwrite: true
  })
}

function animateClose(): void {
  const el = panelRef.value
  if (!el) {
    isRestingClosed.value = true
    if (props.destroyOnClose) shouldRender.value = false
    return
  }

  gsap.killTweensOf(el)

  if (reducedMotion()) {
    gsap.set(el, { xPercent: 100 })
    isRestingClosed.value = true
    if (props.destroyOnClose) {
      shouldRender.value = false
      hasPositionInit = false
    }
    return
  }

  const currentX = Number(gsap.getProperty(el, 'xPercent')) || 0
  const remainingRatio = Math.max(0.35, Math.min(1, (100 - currentX) / 100))

  gsap.to(el, {
    x: 0,
    xPercent: 100,
    duration: 0.23 * remainingRatio,
    ease: 'power3.inOut',
    overwrite: true,
    onComplete: () => {
      // Only finalize close if still closed (never fires if interrupted by re-open)
      if (!props.visible) {
        isRestingClosed.value = true
        if (props.destroyOnClose) {
          shouldRender.value = false
          hasPositionInit = false
        }
      }
    }
  })
}

watch(
  () => props.visible,
  async (open) => {
    if (open) {
      mountedOnce.value = true
      if (!shouldRender.value) {
        shouldRender.value = true
        hasPositionInit = false
      }
      await nextTick()
      animateOpen()
    } else {
      animateClose()
    }
  }
)

function handleKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !props.visible) return
  // Do not steal Escape if a top-layer popper (Select menu) or confirmation dialog is active
  if (
    document.querySelector('[data-reka-popper-content-wrapper]') ||
    document.querySelector('.t-dialog__ctx .t-dialog')
  ) {
    return
  }
  event.stopPropagation()
  close()
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
  if (panelRef.value) {
    gsap.set(panelRef.value, { x: 0, xPercent: props.visible ? 0 : 100 })
    hasPositionInit = true
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
  if (panelRef.value) {
    gsap.killTweensOf(panelRef.value)
  }
})

const panelClasses = computed(() =>
  [
    'ceru-rsd-panel',
    props.frosted ? 'is-frosted-glass' : 'is-solid-surface',
    props.animateSize && 'has-size-transition',
    !props.reservePlayerSpace && 'without-player-space',
    isFullPlayImmersive.value && 'is-fullscreen-immersive',
    isRestingClosed.value && !props.visible && 'is-resting-closed',
    props.drawerClass
  ]
    .filter(Boolean)
    .join(' ')
)
</script>

<template>
  <Teleport to="body">
    <!-- Transparent click-outside mask (same pattern as PlaylistDrawer.vue .cover) -->
    <div
      v-if="visible"
      class="ceru-rsd-mask"
      :style="{ zIndex: zIndex }"
      @click="close"
    ></div>

    <!-- Interruption-proof Monotonic GSAP Right-Side Drawer Panel -->
    <aside
      v-if="shouldRender && (mountedOnce || !destroyOnClose)"
      ref="panelRef"
      :class="panelClasses"
      :style="{
        width: size,
        zIndex: zIndex + 1
      }"
      :aria-hidden="!visible"
      @click.stop
    >
      <div class="ceru-rsd-body">
        <slot :immersive="isFullPlayImmersive" />
      </div>
    </aside>
  </Teleport>
</template>

<style scoped lang="scss">
.ceru-rsd-mask {
  position: fixed;
  inset: 0;
  background: transparent;
  -webkit-app-region: no-drag;
}

.ceru-rsd-panel {
  position: fixed;
  right: 0;
  top: 72px;
  bottom: calc(var(--play-bottom-height, 80px) + 8px);
  display: flex;
  flex-direction: column;
  border-radius: 18px 0 0 18px;
  overflow: hidden;
  will-change: transform;
  -webkit-app-region: no-drag;
  transition:
    background-color 0.26s ease,
    box-shadow 0.26s ease,
    color 0.26s ease,
    width var(--ceru-drawer-size-duration, 0s) cubic-bezier(0.22, 1, 0.36, 1),
    bottom var(--ceru-drawer-size-duration, 0s) cubic-bezier(0.22, 1, 0.36, 1);

  &.without-player-space {
    bottom: 8px;
  }

  @media (prefers-reduced-motion: no-preference) {
    &.has-size-transition {
      --ceru-drawer-size-duration: 0.28s;
    }
  }

  &.is-resting-closed {
    visibility: hidden;
    pointer-events: none;
  }

  &.is-solid-surface {
    background: var(--td-bg-color-container, #ffffff);
    color: var(--td-text-color-primary);
    box-shadow: 0 8px 36px rgb(0 0 0 / 16%);
  }

  &.is-frosted-glass {
    border-radius: 20px 0 0 20px;
    background: var(--ap-surface);
    backdrop-filter: saturate(180%) blur(32px);
    -webkit-backdrop-filter: saturate(180%) blur(32px);
    box-shadow:
      -12px 0 40px rgba(0, 0, 0, 0.09),
      inset 0.5px 0 0 var(--ap-hairline);
  }

  // FullPlay immersive dark smoked glass (matches PlaylistDrawer.full-screen-mode)
  &.is-fullscreen-immersive {
    --ap-surface: rgba(16, 18, 24, 0.56);
    --ap-nav-solid: rgba(18, 20, 26, 0.88);
    --ap-nav-mid: rgba(18, 20, 26, 0.52);
    --ap-card: rgba(255, 255, 255, 0.1);
    --ap-card-hover: rgba(255, 255, 255, 0.18);
    --ap-card-solid: rgba(36, 38, 46, 0.88);
    --ap-scrollbar-thumb: rgba(255, 255, 255, 0.3);
    --ap-scrollbar-thumb-hover: rgba(255, 255, 255, 0.5);
    --ap-popover: rgba(30, 32, 38, 0.94);
    --ap-text: rgba(255, 255, 255, 0.95);
    --ap-text-2: rgba(255, 255, 255, 0.65);
    --ap-text-3: rgba(255, 255, 255, 0.4);
    --ap-fill: rgba(255, 255, 255, 0.14);
    --ap-fill-hover: rgba(255, 255, 255, 0.22);
    --ap-fill-soft: rgba(255, 255, 255, 0.08);
    --ap-hairline: rgba(255, 255, 255, 0.14);
    --ap-hairline-soft: rgba(255, 255, 255, 0.08);
    --ap-segment-active: rgba(255, 255, 255, 0.22);
    --ap-segment-shadow: 0 1px 4px rgba(0, 0, 0, 0.28);
    --ap-shadow-card: 0 4px 16px rgba(0, 0, 0, 0.18);

    --td-text-color-primary: rgba(255, 255, 255, 0.94);
    --td-text-color-secondary: rgba(255, 255, 255, 0.66);
    --td-text-color-placeholder: rgba(255, 255, 255, 0.42);
    --td-bg-color-container: rgba(24, 26, 32, 0.48);
    --td-bg-color-container-hover: rgba(255, 255, 255, 0.1);
    --td-bg-color-secondarycontainer: rgba(255, 255, 255, 0.1);
    --td-component-border: rgba(255, 255, 255, 0.12);
    --td-scroll-track-color: transparent;
    --td-scrollbar-color: rgba(255, 255, 255, 0.3);
    --td-scrollbar-hover-color: rgba(255, 255, 255, 0.5);

    background: rgba(14, 16, 22, 0.54);
    backdrop-filter: saturate(180%) blur(32px);
    -webkit-backdrop-filter: saturate(180%) blur(32px);
    box-shadow:
      -12px 0 42px rgba(0, 0, 0, 0.36),
      inset 0.5px 0 0 rgba(255, 255, 255, 0.14);
    color: rgba(255, 255, 255, 0.94);
  }
}

.ceru-rsd-body {
  width: 100%;
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
</style>
