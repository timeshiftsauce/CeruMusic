<template>
  <span class="market-icon" :style="{ '--hue': icon?.hue ?? 215 }" aria-hidden="true">
    <img
      v-if="image"
      :key="image"
      :src="image"
      alt=""
      decoding="async"
      referrerpolicy="no-referrer"
      @error="imageIndex++"
    />
    <span v-else-if="icon?.type === 'emoji'" class="emoji">{{ icon.text }}</span>
    <component v-else :is="glyph" class="market-glyph" />
  </span>
</template>
<script setup lang="ts">
import { computed, ref, watch, type Component } from 'vue'
import type { MarketIcon } from '@common/pluginMarket'
import { marketImageRoutes } from './marketImageRoutes'
import {
  CloudIcon,
  FileImportIcon,
  MobileIcon,
  MusicIcon,
  PlayCircleIcon,
  SoundIcon,
  SwapIcon,
  UserCircleIcon
} from 'tdesign-icons-vue-next'
const props = defineProps<{ icon?: MarketIcon; nodeId?: string | null }>()
const presets = new Map<string, Component>([
  ['mobile', MobileIcon],
  ['play-circle', PlayCircleIcon],
  ['file-import', FileImportIcon],
  ['cloud', CloudIcon],
  ['user-circle', UserCircleIcon],
  ['swap', SwapIcon],
  ['sound', SoundIcon],
  ['music', MusicIcon]
])
const glyph = computed(() =>
  props.icon?.type === 'preset' ? (presets.get(props.icon.name) ?? MusicIcon) : MusicIcon
)
const routes = computed(() =>
  props.icon?.type === 'image' ? marketImageRoutes(props.icon.src, props.nodeId) : []
)
const imageIndex = ref(0)
watch(routes, () => {
  imageIndex.value = 0
})
const image = computed(() => routes.value[imageIndex.value])
</script>
<style scoped>
.market-icon {
  position: relative;
  isolation: isolate;
  display: inline-grid;
  place-items: center;
  width: 46px;
  height: 46px;
  flex: none;
  color: white;
  font-size: 24px;
  overflow: hidden;
  border-radius: 13px;
  background: linear-gradient(140deg, hsl(var(--hue) 59% 55%), hsl(var(--hue) 57% 35%));
  box-shadow:
    0 2px 4px #15212118,
    inset 0 1px 1px #ffffff40;
}
.market-icon::before {
  content: '';
  position: absolute;
  z-index: -1;
  width: 90%;
  height: 90%;
  border: 1px solid #ffffff32;
  outline: 5px double #ffffff12;
  border-radius: 50%;
  left: 44%;
  top: 53%;
}
.market-icon > svg.market-glyph {
  display: block;
  place-self: center;
  margin: 0;
  width: 1em;
  height: 1em;
  font-size: inherit;
  line-height: 1;
}
.market-icon > img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.market-icon > .emoji {
  line-height: 1;
  font-family: 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif;
}
</style>
