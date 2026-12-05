<template>
  <div class="review">
    <div class="narrow-tabs" role="group" aria-label="插件详情">
      <button :aria-pressed="pane === 'readme'" @click="pane = 'readme'">插件说明</button>
      <button :aria-pressed="pane === 'permissions'" @click="pane = 'permissions'">
        申请的权限
      </button>
    </div>
    <div class="review-columns" :data-pane="pane">
      <PluginMarketReadme :entry="entry" :node-id="nodeId" />
      <section class="permission-pane" tabindex="0" aria-label="申请的权限">
        <div class="permissions-heading">
          <h4><t-icon name="secured" />申请的权限</h4>
          <span v-if="review">{{ review.permissions.length }} 项</span>
        </div>
        <Transition name="market-content" mode="out-in">
          <div v-if="error" class="review-status" role="alert">
            <span>{{ error }}</span
            ><t-button size="small" variant="outline" @click="$emit('retry')">重新读取</t-button>
          </div>
          <PluginMarketSkeleton
            v-else-if="!review"
            kind="permissions"
            label="正在校验安装包并读取权限"
          />
          <div v-else-if="!review.permissions.length" class="review-status">
            这个插件没有声明权限。
          </div>
          <ul v-else class="requests">
            <li
              v-for="p in review.permissions"
              :key="p.key"
              :class="{ elevated: p.name === 'runtime.trusted' }"
            >
              <div class="request-heading">
                <strong>{{ p.title }}</strong
                ><span v-if="p.change" class="change">{{ p.change }}</span
                ><small>{{ p.optional ? '可选' : '必需' }}</small>
              </div>
              <p>{{ p.reason }}</p>
              <p v-if="p.name === 'runtime.trusted'" class="trust-note">
                允许后可运行原生代码并访问本机文件。
              </p>
              <details v-if="p.scope && Object.keys(p.scope).length">
                <summary>查看访问范围</summary>
                <dl>
                  <template v-for="(value, key) in p.scope" :key="key"
                    ><dt>{{ key }}</dt>
                    <dd>{{ scopeText(value) }}</dd></template
                  >
                </dl>
              </details>
              <code>{{ p.name }}</code>
            </li>
          </ul>
        </Transition>
        <p v-if="review?.componentViews" class="note">此插件包含在应用内运行的界面组件。</p>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import type { MarketEntry, MarketReview } from '@common/pluginMarket'
import PluginMarketSkeleton from './PluginMarketSkeleton.vue'
import PluginMarketReadme from './PluginMarketReadme.vue'
import { ref } from 'vue'
const pane = ref<'readme' | 'permissions'>('readme')
import './pluginPermissionDialog.css'
defineProps<{ entry: MarketEntry; nodeId?: string | null; review?: MarketReview; error: string }>()
defineEmits<{ retry: [] }>()
function scopeText(value: unknown): string {
  if (Array.isArray(value)) return value.map(scopeText).join('、')
  return value && typeof value === 'object' ? JSON.stringify(value) : String(value)
}
</script>
<style scoped>
.review {
  display: grid;
  gap: 15px;
  padding: 1px 4px 4px 0;
  color: var(--td-text-color-primary);
}
.review h3,
.review h4,
.review p,
.review ul {
  margin: 0;
}
.note {
  color: var(--td-text-color-secondary);
  line-height: 1.65;
}
.permissions-heading,
.permissions-heading h4,
.request-heading {
  display: flex;
  align-items: center;
  gap: 7px;
}
.permissions-heading {
  justify-content: space-between;
  padding-top: 12px;
  border-top: 1px solid var(--td-component-border);
}
.permissions-heading h4 {
  font-size: 15px;
}
.permissions-heading > span,
.request-heading small,
code {
  font-size: 12px;
  color: var(--td-text-color-secondary);
}
.requests {
  list-style: none;
  padding: 0;
  border: 1px solid var(--td-component-border);
  border-radius: 11px;
  overflow: hidden;
}
.requests li {
  padding: 11px 13px;
}
.requests li + li {
  border-top: 1px solid var(--td-component-border);
}
.requests li p {
  margin: 3px 0 1px;
  font-size: 13px;
  color: var(--td-text-color-secondary);
}
.request-heading small {
  margin-left: auto;
}
.request-heading .change {
  font-size: 11px;
  color: var(--td-brand-color);
  background: var(--td-brand-color-light);
  padding: 1px 6px;
  border-radius: 4px;
}
.requests code {
  font-size: 11px;
  overflow-wrap: anywhere;
}
.elevated {
  background: var(--td-warning-color-light);
}
.note {
  font-size: 12px;
}
summary {
  cursor: pointer;
  width: fit-content;
  color: var(--td-brand-color);
  font-size: 12px;
}
dl {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 12px;
  padding: 8px 10px;
  margin: 5px 0;
  background: var(--td-bg-color-secondarycontainer);
  border-radius: 6px;
  font-size: 12px;
}
dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.review-status {
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 16px;
  border-radius: 9px;
  background: var(--td-bg-color-secondarycontainer);
}
.review {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  gap: 0;
  padding: 0;
}
.review-columns {
  display: grid;
  grid-template-columns: minmax(0, 1.48fr) minmax(290px, 1fr);
  min-height: 0;
  flex: 1;
}
.permission-pane {
  min-height: 0;
  min-width: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--td-scrollbar-color) transparent;
  border-left: 1px solid var(--td-component-border);
  padding: 20px clamp(16px, 2vw, 24px);
  background: color-mix(
    in srgb,
    var(--td-bg-color-secondarycontainer) 38%,
    var(--td-bg-color-container)
  );
}
.permission-pane .permissions-heading {
  border: 0;
  padding: 0;
  margin: 0 0 18px;
}
.requests {
  background: var(--td-bg-color-container);
}
.permission-pane .note {
  margin-top: 12px;
}
.narrow-tabs {
  display: none;
}
@media (max-width: 740px) {
  .review-columns {
    grid-template-columns: minmax(0, 1fr);
  }
  .narrow-tabs {
    display: flex;
    gap: 5px;
    padding: 6px 14px;
    border-bottom: 1px solid var(--td-component-border);
  }
  .narrow-tabs button {
    border: 0;
    background: transparent;
    border-radius: 6px;
    padding: 5px 12px;
    color: var(--td-text-color-secondary);
    cursor: pointer;
  }
  .narrow-tabs button[aria-pressed='true'] {
    background: var(--td-brand-color-light);
    color: var(--td-brand-color);
  }
  .review-columns[data-pane='permissions'] :deep(.readme-pane),
  .review-columns[data-pane='readme'] .permission-pane {
    display: none;
  }
  .permission-pane {
    border: 0;
  }
}
</style>
