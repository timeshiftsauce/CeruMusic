<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

export interface SegmentedOption {
  value: string
  label: string
}

const props = withDefaults(
  defineProps<{
    modelValue: string
    options: SegmentedOption[]
    size?: 'default' | 'sm'
    block?: boolean
  }>(),
  {
    size: 'default',
    block: false
  }
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
}>()

const trackRef = ref<HTMLElement | null>(null)
const thumbX = ref(0)
const thumbW = ref(0)
const ready = ref(false)
let ro: ResizeObserver | null = null

function updateThumb(immediate = false): void {
  const track = trackRef.value
  if (!track) return
  const idx = Math.max(
    0,
    props.options.findIndex((o) => o.value === props.modelValue)
  )
  const buttons = track.querySelectorAll<HTMLButtonElement>('.ap-seg-btn')
  const target = buttons[idx]
  if (!target) return

  thumbX.value = target.offsetLeft
  thumbW.value = target.offsetWidth
  if (immediate) {
    ready.value = false
    requestAnimationFrame(() => {
      ready.value = true
    })
  } else {
    ready.value = true
  }
}

watch(
  () => [props.modelValue, props.options.length],
  () => {
    nextTick(() => updateThumb(false))
  }
)

onMounted(() => {
  nextTick(() => {
    updateThumb(true)
    if (trackRef.value) {
      ro = new ResizeObserver(() => updateThumb(false))
      ro.observe(trackRef.value)
    }
  })
})

onBeforeUnmount(() => {
  ro?.disconnect()
})
</script>

<template>
  <div
    ref="trackRef"
    class="ap-seg-track"
    :class="[`is-${size}`, { 'is-block': block }]"
    role="tablist"
  >
    <span
      class="ap-seg-thumb"
      :class="{ animated: ready }"
      :style="{
        width: `${thumbW}px`,
        transform: `translate3d(${thumbX}px, 0, 0)`
      }"
      aria-hidden="true"
    ></span>

    <button
      v-for="opt in options"
      :key="opt.value"
      type="button"
      role="tab"
      class="ap-seg-btn"
      :class="{ active: modelValue === opt.value }"
      :aria-selected="modelValue === opt.value"
      @click="emit('update:modelValue', opt.value)"
    >
      {{ opt.label }}
    </button>
  </div>
</template>

<style scoped lang="scss">
.ap-seg-track {
  position: relative;
  display: inline-grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  align-items: center;
  padding: 2.5px;
  border-radius: 10px;
  background: var(--ap-fill);
  user-select: none;
  isolation: isolate;

  &.is-block {
    display: grid;
    width: 100%;
  }

  &.is-sm {
    padding: 2px;
    border-radius: 8.5px;

    .ap-seg-thumb {
      top: 2px;
      bottom: 2px;
      border-radius: 6.5px;
    }

    .ap-seg-btn {
      height: 25px;
      padding: 0 11px;
      font-size: 11.5px;
      border-radius: 6.5px;
    }
  }
}

.ap-seg-thumb {
  position: absolute;
  top: 2.5px;
  bottom: 2.5px;
  left: 0;
  border-radius: 8px;
  background: var(--ap-segment-active);
  box-shadow: var(--ap-segment-shadow);
  z-index: 0;
  pointer-events: none;
  will-change: transform, width;

  &.animated {
    transition:
      transform 0.32s cubic-bezier(0.32, 0.72, 0, 1),
      width 0.32s cubic-bezier(0.32, 0.72, 0, 1);
  }
}

.ap-seg-btn {
  position: relative;
  z-index: 1;
  height: 29px;
  padding: 0 13px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ap-text-2);
  font-family: var(--ap-font);
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  outline: none;
  transition: color 0.22s ease;

  &:hover:not(.active) {
    color: var(--ap-text);
  }

  &.active {
    color: var(--ap-text);
    font-weight: 550;
  }

  &:focus-visible {
    box-shadow: 0 0 0 2px var(--ap-ring);
  }
}
</style>
