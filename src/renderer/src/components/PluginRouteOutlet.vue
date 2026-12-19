<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { activePluginContributions, contributionsLoaded, isPluginPageVisible } from '@renderer/services/pluginState'
const route = useRoute()
const available = computed(() => activePluginContributions.value.some(plugin =>
  plugin.pluginId === route.params.pluginId && plugin.descriptor.pages.some(page =>
    page.id === route.params.pageId && isPluginPageVisible(page))))
</script>
<template>
  <div id="plugin-route-outlet" class="plugin-route-outlet">
    <p v-if="!available" role="status">{{ contributionsLoaded ? '插件页面不可用' : '正在加载插件页面…' }}</p>
  </div>
</template>
<style scoped>
.plugin-route-outlet {
  width: 100%;
  max-width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 240px;
  contain: inline-size;
  overflow: hidden;
}
</style>
