<template>
  <div id="plugin-settings" class="plugin-section">
    <t-tabs v-model="tab" class="plugin-view-tabs" size="large" aria-label="插件设置页面">
      <t-tab-panel value="installed" label="插件管理" />
      <t-tab-panel value="market" label="插件市场" />
      <t-tab-panel value="routing" label="能力分配" />
    </t-tabs>
    <div class="panel-stage" :style="{ '--offset': direction + 'px' }">
      <Transition name="plugin-panel" mode="out-in">
        <KeepAlive>
          <component :is="panels[tab]" :key="tab">
            <template #navigation
              ><span class="section-heading">{{ titles[tab] }}</span></template
            >
          </component>
        </KeepAlive>
      </Transition>
    </div>
  </div>
</template>
<script setup lang="ts">
import { ref, watch } from 'vue'
import Plugins from '@renderer/components/Settings/plugins.vue'
import PluginRoutingPanel from '@renderer/components/Settings/PluginRoutingPanel.vue'
import PluginMarketPanel from '@renderer/components/Settings/PluginMarketPanel.vue'
const panels = { installed: Plugins, market: PluginMarketPanel, routing: PluginRoutingPanel }
const titles = { installed: '已安装的插件', market: '插件市场', routing: '能力分配' }
const tab = ref<keyof typeof panels>('installed')
const direction = ref(10)
watch(
  tab,
  (next, prev) => {
    const order = Object.keys(panels)
    direction.value = order.indexOf(next) > order.indexOf(prev) ? 10 : -10
  },
  { flush: 'sync' }
)
</script>
<style scoped>
.plugin-section {
  display: flex;
  flex-direction: column;
  flex: 1;
  height: 100%;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}
.panel-stage {
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  padding-top: 12px;
}
.section-heading {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.plugin-panel-enter-active {
  transition:
    opacity 190ms ease-out,
    transform 240ms cubic-bezier(0.2, 0.8, 0.2, 1);
}
.plugin-panel-leave-active {
  transition:
    opacity 90ms ease-in,
    transform 90ms ease-in;
  pointer-events: none;
}
.plugin-panel-enter-from {
  opacity: 0;
  transform: translateX(var(--offset));
}
.plugin-panel-leave-to {
  opacity: 0;
  transform: translateX(calc(-0.5 * var(--offset)));
}
@media (prefers-reduced-motion: reduce) {
  .plugin-panel-enter-active,
  .plugin-panel-leave-active {
    transition: none;
  }
  .plugin-view-tabs :deep(.t-tabs__bar) {
    transition: none;
  }
}
.plugin-section :deep(.plugins-container),
.plugin-section :deep(.routing-panel) {
  max-width: none;
  margin: 0;
  padding: 0;
}
.plugin-view-tabs {
  flex: none;
  max-width: 100%;
  background: transparent;
}
.plugin-view-tabs :deep(.t-tabs__nav-item) {
  height: 40px;
  padding-inline: 14px;
  font-size: 16px;
}
.plugin-view-tabs :deep(.t-tabs__nav-item.t-is-active) {
  font-weight: 600;
}
.plugin-view-tabs :deep(.t-tabs__content) {
  display: none;
}
</style>
