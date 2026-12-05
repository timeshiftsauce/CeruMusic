<script setup>
import { ref, watch } from 'vue'

const props = defineProps({ text: String, active: Boolean })
const frame = ref(null)
const label = ref(null)
const overflows = ref(false)
watch([frame, label, () => props.active], ([viewport, content, active], _, onCleanup) => {
  if (!active || !viewport || !content) {
    overflows.value = false
    return
  }
  const measure = () => {
    overflows.value = content.offsetWidth > viewport.clientWidth + 1
  }
  const observer = new ResizeObserver(measure)
  observer.observe(viewport)
  observer.observe(content)
  onCleanup(() => observer.disconnect())
  measure()
}, { flush: 'post' })
</script>

<template>
  <span ref="frame" class="text-frame" :class="{ enabled: active, moving: overflows }">
    <span :key="text" class="text-belt"
      ><span ref="label">{{ text }}</span
      ><span v-if="overflows" aria-hidden="true">{{ text }}</span></span
    >
  </span>
</template>

<style scoped>
.text-belt,
.text-belt > span {
  font-weight: inherit;
}
.enabled {
  display: block;
  overflow: hidden;
  white-space: nowrap;
}
.enabled .text-belt {
  display: flex;
  width: max-content;
}
.moving .text-belt {
  animation: marquee 16s linear infinite;
}
.moving .text-belt > span {
  margin-right: 2em;
}
@keyframes marquee {
  0%,
  18% {
    transform: translateX(0);
  }
  88%,
  100% {
    transform: translateX(-50%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .moving .text-belt {
    animation: none;
    display: block;
    width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .moving [aria-hidden] {
    display: none;
  }
  .moving .text-belt > span { margin-right: 0; }
}
</style>
