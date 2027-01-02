<script setup lang="ts">
import { computed } from 'vue'
import FishIcon from './FishIcon.vue'

const props = withDefaults(
  defineProps<{
    count: 1 | 2 | 3
    baseSize?: number
    spread?: boolean
  }>(),
  {
    baseSize: 32,
    spread: false
  }
)

const containerStyle = computed(() => {
  const s = props.baseSize
  if (props.count <= 1) {
    return { width: `${s}px`, height: `${s + 2}px` }
  }
  if (props.count === 2) {
    return { width: `${Math.round(s * 1.54)}px`, height: `${s + 4}px` }
  }
  return { width: `${Math.round(s * 1.94)}px`, height: `${s + 6}px` }
})
</script>

<template>
  <span class="fish-stack" :class="[`c-${count}`, { spread }]" :style="containerStyle">
    <template v-if="count <= 1">
      <span class="coin-wrap front">
        <FishIcon :size="baseSize" variant="coin-face" />
      </span>
    </template>

    <template v-else-if="count === 2">
      <span class="coin-wrap back-left">
        <FishIcon :size="Math.round(baseSize * 0.88)" variant="coin-face" />
      </span>
      <span class="coin-wrap front-right">
        <FishIcon :size="baseSize" variant="coin-face" />
      </span>
    </template>

    <template v-else>
      <span class="coin-wrap wing-left">
        <FishIcon :size="Math.round(baseSize * 0.82)" variant="coin-face" />
      </span>
      <span class="coin-wrap wing-right">
        <FishIcon :size="Math.round(baseSize * 0.82)" variant="coin-face" />
      </span>
      <span class="coin-wrap front-center">
        <FishIcon :size="Math.round(baseSize * 1.04)" variant="coin-face" />
      </span>
    </template>
  </span>
</template>

<style scoped lang="scss">
.fish-stack {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.coin-wrap {
  position: absolute;
  display: inline-flex;
  border-radius: 999px;
  transition: transform 0.22s cubic-bezier(0.34, 1.56, 0.64, 1);

  &.front,
  &.front-right,
  &.front-center {
    filter: drop-shadow(0 4px 10px rgba(255, 159, 67, 0.34));
    z-index: 2;
  }

  &.back-left {
    left: 0;
    top: 2px;
    transform: rotate(-10deg);
    filter: drop-shadow(0 2px 5px rgba(0, 0, 0, 0.16));
    z-index: 1;
  }

  &.front-right {
    right: 0;
    top: 1px;
  }

  &.wing-left {
    left: 0;
    top: 4px;
    transform: rotate(-14deg);
    filter: drop-shadow(0 2px 5px rgba(0, 0, 0, 0.16));
    z-index: 1;
  }

  &.wing-right {
    right: 0;
    top: 4px;
    transform: rotate(14deg);
    filter: drop-shadow(0 2px 5px rgba(0, 0, 0, 0.16));
    z-index: 1;
  }

  &.front-center {
    top: 0;
  }
}

.fish-stack.spread {
  .back-left {
    transform: translate(-3px, -1px) rotate(-14deg);
  }
  .front-right {
    transform: translate(3px, -2px) scale(1.04);
  }
  .wing-left {
    transform: translate(-4px, -1px) rotate(-20deg);
  }
  .wing-right {
    transform: translate(4px, -1px) rotate(20deg);
  }
  .front-center {
    transform: translateY(-2px) scale(1.06);
  }
}
</style>
