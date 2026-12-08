<script setup lang="ts">
import { gsap } from 'gsap'

defineProps<{
  open: boolean
}>()

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

function onBeforeEnter(el: Element): void {
  const node = el as HTMLElement
  if (reducedMotion()) return
  gsap.killTweensOf(node)
  gsap.set(node, {
    height: 0,
    opacity: 0,
    overflow: 'hidden'
  })
}

function onEnter(el: Element, done: () => void): void {
  const node = el as HTMLElement
  if (reducedMotion()) {
    gsap.set(node, { clearProps: 'all' })
    done()
    return
  }
  gsap.killTweensOf(node)
  const targetHeight = node.scrollHeight
  gsap.to(node, {
    height: targetHeight,
    opacity: 1,
    duration: 0.32,
    ease: 'power3.out',
    onComplete: () => {
      gsap.set(node, { height: 'auto', overflow: 'visible' })
      done()
    }
  })
}

function onAfterEnter(el: Element): void {
  gsap.set(el as HTMLElement, { height: 'auto', opacity: 1, overflow: 'visible' })
}

function onLeave(el: Element, done: () => void): void {
  const node = el as HTMLElement
  if (reducedMotion()) {
    done()
    return
  }
  gsap.killTweensOf(node)
  gsap.set(node, {
    height: node.offsetHeight,
    overflow: 'hidden'
  })
  gsap.to(node, {
    height: 0,
    opacity: 0,
    duration: 0.24,
    ease: 'power3.inOut',
    onComplete: done
  })
}
</script>

<template>
  <Transition
    :css="false"
    @before-enter="onBeforeEnter"
    @enter="onEnter"
    @after-enter="onAfterEnter"
    @leave="onLeave"
  >
    <div v-if="open" class="ap-expand-outer">
      <div class="ap-expand-inner">
        <slot />
      </div>
    </div>
  </Transition>
</template>

<style scoped lang="scss">
.ap-expand-outer {
  max-width: 100%;
  min-width: 0;
  will-change: height, opacity;
}

.ap-expand-inner {
  max-width: 100%;
  min-width: 0;
  display: flow-root;
}
</style>
