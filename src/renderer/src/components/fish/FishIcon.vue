<script setup lang="ts">
import { computed } from 'vue'
import coinFaceUrl from '@renderer/assets/fish/fish_coin_face.svg'
import coinNoFaceUrl from '@renderer/assets/fish/fish_coin_noface.svg'
import iconFaceUrl from '@renderer/assets/fish/fish_icon_face.svg'
import iconNoFaceUrl from '@renderer/assets/fish/fish_icon_noface.svg'

export type FishIconVariant = 'coin-face' | 'coin-noface' | 'icon-face' | 'icon-noface'

const props = withDefaults(
  defineProps<{
    size?: number
    variant?: FishIconVariant
    alt?: string
  }>(),
  {
    size: 24,
    variant: 'coin-face',
    alt: '小鱼干'
  }
)

const src = computed(() => {
  switch (props.variant) {
    case 'coin-noface':
      return coinNoFaceUrl
    case 'icon-face':
      return iconFaceUrl
    case 'icon-noface':
      return iconNoFaceUrl
    case 'coin-face':
    default:
      return coinFaceUrl
  }
})
</script>

<template>
  <img
    :src="src"
    :alt="alt"
    :width="size"
    :height="size"
    class="ceru-fish-icon"
    :style="{ width: `${size}px`, height: `${size}px` }"
    draggable="false"
  />
</template>

<style scoped>
.ceru-fish-icon {
  display: inline-block;
  flex-shrink: 0;
  object-fit: contain;
  user-select: none;
  pointer-events: none;
}
</style>
