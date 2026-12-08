<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { gsap } from 'gsap'

const outerRef = ref<HTMLElement | null>(null)
const innerRef = ref<HTMLElement | null>(null)
let ro: ResizeObserver | null = null
let lastHeight = -1
let ready = false

function syncHeight(): void {
  const outer = outerRef.value
  const inner = innerRef.value
  if (!outer || !inner) return

  const nextHeight = Math.ceil(inner.getBoundingClientRect().height)
  if (nextHeight <= 0) return

  if (!ready || lastHeight < 0 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    lastHeight = nextHeight
    return
  }

  if (Math.abs(nextHeight - lastHeight) < 1) return

  const fromHeight = lastHeight
  lastHeight = nextHeight

  gsap.killTweensOf(outer)
  gsap.fromTo(
    outer,
    { height: fromHeight, overflow: 'hidden' },
    {
      height: nextHeight,
      duration: 0.32,
      ease: 'power3.out',
      onComplete: () => {
        gsap.set(outer, { height: 'auto', overflow: 'visible' })
      }
    }
  )
}

onMounted(() => {
  nextTick(() => {
    if (!innerRef.value) return
    lastHeight = Math.ceil(innerRef.value.getBoundingClientRect().height)
    ro = new ResizeObserver(() => syncHeight())
    ro.observe(innerRef.value)
    requestAnimationFrame(() => {
      ready = true
    })
  })
})

onBeforeUnmount(() => {
  ro?.disconnect()
  if (outerRef.value) gsap.killTweensOf(outerRef.value)
})
</script>

<template>
  <div ref="outerRef" class="ap-smooth-size">
    <div ref="innerRef" class="ap-smooth-inner">
      <slot />
    </div>
  </div>
</template>

<style scoped lang="scss">
.ap-smooth-size {
  width: 100%;
  will-change: height;
}

.ap-smooth-inner {
  display: flow-root;
  width: 100%;
}
</style>
