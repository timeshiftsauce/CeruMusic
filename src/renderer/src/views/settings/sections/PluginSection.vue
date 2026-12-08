<template>
  <div id="plugin-settings" class="plugin-section">
    <t-tabs v-model="tab" class="plugin-view-tabs" size="large" aria-label="插件设置页面">
      <t-tab-panel value="installed">
        <template #label>
          <span class="tab-label-wrap">
            插件管理
            <span v-if="updatablePluginCount > 0" class="tab-update-pill">{{
              updatablePluginCount
            }}</span>
          </span>
        </template>
      </t-tab-panel>
      <t-tab-panel value="market">
        <template #label>
          <span class="tab-label-wrap">
            插件市场
            <span v-if="updatablePluginCount > 0" class="tab-update-pill subtle">{{
              updatablePluginCount
            }}</span>
          </span>
        </template>
      </t-tab-panel>
      <t-tab-panel value="routing" label="能力分配" />
    </t-tabs>
    <div class="panel-stage" :style="{ '--offset': direction + 'px' }">
      <Transition name="plugin-panel" mode="out-in" @enter="onSubPanelEnter">
        <KeepAlive>
          <component
            :is="panels[tab]"
            :key="tab"
            @open-extension="$emit('open-extension', $event)"
            @open-market="openMarketUpdates"
          >
            <template #navigation
              ><span class="section-heading">{{ titles[tab] }}</span></template
            >
          </component>
        </KeepAlive>
      </Transition>
    </div>

    <t-dialog
      :visible="Boolean(activeQuickReview)"
      dialog-class-name="ceru-permission-dialog market-review-dialog"
      placement="center"
      width="min(1120px, calc(100vw - 40px))"
      attach="body"
      :prevent-scroll-through="true"
      @close="dismissActiveQuickReview"
    >
      <template #header>
        <div v-if="activeQuickReview" class="quick-review-product">
          <PluginMarketIcon
            :icon="activeQuickReview.entry.icon"
            :node-id="marketCatalogState?.active"
          />
          <div class="quick-review-info">
            <h2>{{ activeQuickReview.entry.name }} · 更新权限确认</h2>
            <p>
              {{ activeQuickReview.entry.author }} · {{ activeQuickReview.entry.license }}
              <span>V{{ activeQuickReview.entry.apiVersion }}</span>
              <span>
                {{
                  activeQuickReview.previous.split('/')[1]
                    ? activeQuickReview.previous.split('/')[1] + ' → '
                    : ''
                }}{{ activeQuickReview.entry.version }}
              </span>
            </p>
          </div>
        </div>
      </template>
      <template #footer>
        <div v-if="activeQuickReview" class="quick-review-footer">
          <span role="status">
            <t-icon name="check-circle" /> SHA-256 已校验 · 本次更新包含权限或环境变更，请确认后继续
          </span>
          <t-button theme="default" variant="outline" @click="dismissActiveQuickReview">
            暂不更新
          </t-button>
          <t-button
            theme="primary"
            :loading="updatingPluginIds.has(activeQuickReview.entry.id)"
            :disabled="activeQuickReview.review.compatibility?.compatible === false"
            @click="confirmActiveQuickReview"
          >
            确认授权并更新
          </t-button>
        </div>
      </template>
      <PluginMarketReview
        v-if="activeQuickReview"
        :entry="activeQuickReview.entry"
        :node-id="marketCatalogState?.active"
        :host="hostEnvironment"
        :review="activeQuickReview.review"
        error=""
      />
    </t-dialog>
  </div>
</template>
<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { runStaggerReveal } from '@renderer/composables/useAppleFluidMotion'
import Plugins from '@renderer/components/Settings/plugins.vue'
import PluginRoutingPanel from '@renderer/components/Settings/PluginRoutingPanel.vue'
import PluginMarketPanel from '@renderer/components/Settings/PluginMarketPanel.vue'
import PluginMarketReview from '@renderer/components/Settings/PluginMarketReview.vue'
import PluginMarketIcon from '@renderer/components/Settings/PluginMarketIcon.vue'
import {
  activeQuickReview,
  confirmActiveQuickReview,
  dismissActiveQuickReview,
  hostEnvironment,
  marketCatalogState,
  updatablePluginCount,
  updatingPluginIds
} from '@renderer/services/pluginMarketUpdates'

defineEmits<{ (e: 'open-extension', key: string): void }>()
const route = useRoute()
const panels = { installed: Plugins, market: PluginMarketPanel, routing: PluginRoutingPanel }
const titles = { installed: '已安装的插件', market: '插件市场', routing: '能力分配' }
const tab = ref<keyof typeof panels>('installed')
const direction = ref(18)
let subRevealCtx: ReturnType<typeof runStaggerReveal> = null

function onSubPanelEnter(el: Element) {
  subRevealCtx?.revert()
  subRevealCtx = runStaggerReveal(
    el as HTMLElement,
    '.plugin-item, .catalog-card, .routing-nav, .routing-group',
    { y: 10, stagger: 0.03, duration: 0.34 }
  )
}

onBeforeUnmount(() => {
  subRevealCtx?.revert()
})

function openMarketUpdates() {
  tab.value = 'market'
}

watch(
  () => route.query.tab,
  (queryTab) => {
    if (queryTab === 'installed' || queryTab === 'market' || queryTab === 'routing') {
      tab.value = queryTab
    }
  },
  { immediate: true }
)

watch(
  tab,
  (next, prev) => {
    const order = Object.keys(panels)
    direction.value = order.indexOf(next) > order.indexOf(prev) ? 18 : -18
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
.tab-label-wrap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.tab-update-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  background: var(--td-brand-color);
  color: var(--td-text-color-anti, #fff);
}
.tab-update-pill.subtle {
  background: var(--td-brand-color-light);
  color: var(--td-brand-color);
}
.quick-review-product {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}
.quick-review-info {
  min-width: 0;
}
.quick-review-info h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 650;
}
.quick-review-info p {
  margin: 4px 0 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--td-text-color-secondary);
}
.quick-review-info p span {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--td-bg-color-secondarycontainer);
}
.quick-review-footer {
  display: flex;
  align-items: center;
  gap: 10px;
}
.quick-review-footer > span {
  margin-right: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--td-text-color-secondary);
}
.quick-review-footer > span .t-icon {
  color: var(--td-success-color);
}
.plugin-panel-enter-active {
  transition:
    opacity 250ms cubic-bezier(0.16, 1, 0.3, 1),
    transform 280ms cubic-bezier(0.16, 1, 0.3, 1),
    filter 220ms cubic-bezier(0.16, 1, 0.3, 1);
}
.plugin-panel-leave-active {
  transition:
    opacity 120ms cubic-bezier(0.4, 0, 1, 1),
    transform 120ms cubic-bezier(0.4, 0, 1, 1);
  pointer-events: none;
}
.plugin-panel-enter-from {
  opacity: 0;
  filter: blur(2px);
  transform: translateX(var(--offset));
}
.plugin-panel-leave-to {
  opacity: 0;
  transform: translateX(calc(-0.5 * var(--offset)));
}
.plugin-view-tabs :deep(.t-tabs__bar) {
  transition: all 280ms cubic-bezier(0.22, 1, 0.36, 1) !important;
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
