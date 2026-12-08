<script setup lang="ts">
import { computed, ref } from 'vue'
import { useAgentStore } from '@renderer/store/Agent'
import type { AgentToolDescriptor, ToolApprovalPolicy } from '@common/agent/types'
import ShInput from './ui/ShInput.vue'
import ShSegmented from './ui/ShSegmented.vue'

const agentStore = useAgentStore()

const filterMode = ref<'all' | 'confirm' | 'plugin'>('all')
const searchKeyword = ref('')

const policyOptions = [
  { value: 'auto', label: '自动' },
  { value: 'confirm', label: '询问' },
  { value: 'disabled', label: '关闭' }
]

const filterOptions = computed(() => {
  const base = [
    { value: 'all', label: '全部' },
    { value: 'confirm', label: '需询问' }
  ]
  if (agentStore.pluginToolsCount > 0) {
    base.push({ value: 'plugin', label: '插件扩展' })
  }
  return base
})

const hasCustomPolicies = computed(
  () => Object.keys(agentStore.config.toolPolicies || {}).length > 0
)

const filteredTools = computed(() => {
  const kw = searchKeyword.value.trim().toLowerCase()
  return agentStore.tools.filter((tool) => {
    if (filterMode.value === 'confirm' && tool.effectivePolicy !== 'confirm') return false
    if (filterMode.value === 'plugin' && tool.source !== 'plugin') return false
    if (kw) {
      return (
        tool.name.toLowerCase().includes(kw) ||
        tool.title.toLowerCase().includes(kw) ||
        tool.description.toLowerCase().includes(kw) ||
        (tool.pluginName && tool.pluginName.toLowerCase().includes(kw))
      )
    }
    return true
  })
})

const groupedTools = computed(() => {
  const groups = [
    { key: 'interaction', label: '交互提问、选项与任务基建' },
    { key: 'player', label: '播放与定时休息' },
    { key: 'queue', label: '当前播放列表' },
    { key: 'search', label: '搜歌、歌单与歌词评论' },
    { key: 'web', label: '在线联网搜索与网页读取' },
    { key: 'playlist', label: '我的歌单与收藏' },
    { key: 'social', label: '一起听、分享与社区' },
    { key: 'audio', label: '音效、卡拉 OK 与投屏' },
    { key: 'local', label: '本地曲库、下载与缓存' },
    { key: 'navigation', label: '页面切换' },
    { key: 'settings', label: '系统设置、日志与剪贴板' },
    { key: 'plugin', label: '插件市场与扩展能力' }
  ]
  return groups
    .map((g) => ({
      ...g,
      items: filteredTools.value.filter((t) => t.category === g.key)
    }))
    .filter((g) => g.items.length > 0)
})

async function changePolicy(tool: AgentToolDescriptor, policy: string): Promise<void> {
  const next = policy as ToolApprovalPolicy
  const value = next === tool.defaultPolicy ? null : next
  await agentStore.setToolPolicy(tool.name, value)
}

async function resetAllPolicies(): Promise<void> {
  await agentStore.updateConfig({ toolPolicies: {} })
}
</script>

<template>
  <div class="ap-safety">
    <div class="safety-bar">
      <ShSegmented
        :model-value="filterMode"
        :options="filterOptions"
        size="sm"
        @update:model-value="(v) => (filterMode = v as any)"
      />

      <div class="bar-right">
        <button v-if="hasCustomPolicies" type="button" class="reset-link" @click="resetAllPolicies">
          恢复默认
        </button>
        <div class="search-col">
          <ShInput v-model="searchKeyword" clearable placeholder="搜索功能…" />
        </div>
      </div>
    </div>

    <div v-if="groupedTools.length === 0" class="ap-empty">未找到匹配项</div>

    <div v-for="group in groupedTools" :key="group.key" class="ap-group">
      <div class="group-caption">{{ group.label }}</div>
      <div class="ap-inset-card">
        <div v-for="item in group.items" :key="item.name" class="ap-tool-row">
          <div class="t-info">
            <div class="t-name">
              <span>{{ item.title }}</span>
              <span v-if="item.source === 'plugin'" class="t-plug">{{ item.pluginName }}</span>
              <code
                v-if="item.source === 'plugin' && !item.name.startsWith('plugin_action__')"
                class="t-code"
              >
                {{ item.name }}
              </code>
            </div>
            <div class="t-desc">{{ item.description }}</div>
          </div>

          <ShSegmented
            :model-value="item.effectivePolicy"
            :options="policyOptions"
            size="sm"
            @update:model-value="(v) => changePolicy(item, v)"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.ap-safety {
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-family: var(--ap-font);
}

.safety-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;

  .bar-right {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .reset-link {
    border: 0;
    padding: 0 4px;
    background: transparent;
    color: var(--ap-accent);
    font-family: var(--ap-font);
    font-size: 12px;
    cursor: pointer;
  }

  .search-col {
    width: 190px;
  }
}

.ap-group {
  display: flex;
  flex-direction: column;
  gap: 6px;

  .group-caption {
    padding: 0 6px;
    font-size: 12px;
    font-weight: 500;
    color: var(--ap-text-2);
  }
}

.ap-inset-card {
  border-radius: 13px;
  background: var(--ap-card);
  box-shadow:
    inset 0 0 0 0.5px var(--ap-hairline),
    var(--ap-shadow-card);
  overflow: hidden;
}

.ap-tool-row {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 11px 16px;

  &:not(:last-child)::after {
    content: '';
    position: absolute;
    left: 16px;
    right: 0;
    bottom: 0;
    height: 0.5px;
    background: var(--ap-hairline);
  }

  .t-info {
    flex: 1;
    min-width: 0;

    .t-name {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 13px;
      font-weight: 500;
      color: var(--ap-text);

      .t-plug {
        font-size: 10.5px;
        padding: 1px 7px;
        border-radius: 999px;
        background: var(--ap-fill-soft);
        color: var(--ap-text-2);
      }

      .t-code {
        font-size: 10.5px;
        padding: 1px 6px;
        border-radius: 5px;
        background: var(--ap-fill-soft);
        color: var(--ap-accent);
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      }
    }

    .t-desc {
      margin-top: 2px;
      font-size: 11.5px;
      color: var(--ap-text-2);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }
}

.ap-empty {
  padding: 24px;
  text-align: center;
  border-radius: 13px;
  background: var(--ap-card);
  color: var(--ap-text-2);
  font-size: 12.5px;
}

@media (max-width: 620px) {
  .ap-tool-row {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
