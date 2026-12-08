<template>
  <div class="routing-panel">
    <div class="routing-intro">
      <div>
        <slot name="navigation"><h3>能力分配</h3></slot>
        <p>按平台选择功能提供方，查看 {{ enabledPlugins.length }} 个已启用插件的扩展。</p>
      </div>
      <t-input
        v-if="enabledPlugins.length"
        v-model="search"
        class="routing-search"
        clearable
        placeholder="搜索功能、平台或插件"
        aria-label="搜索功能、平台或插件"
      >
        <template #prefix-icon><t-icon name="search" /></template>
      </t-input>
    </div>

    <div v-if="!rows.length && !uiGroups.length" class="routing-empty">
      {{
        enabledPlugins.length
          ? '已启用的插件暂未提供可展示的功能。'
          : '启用插件后，即可在这里分配功能和查看扩展。'
      }}
    </div>
    <div
      v-else-if="!visiblePlatforms.length && !visibleContributions.length"
      class="routing-empty"
      role="status"
    >
      没有找到与“{{ search.trim() }}”相关的功能
      <t-button variant="text" theme="primary" @click="search = ''">清除搜索</t-button>
    </div>
    <div v-else class="routing-layout">
      <aside class="routing-nav" aria-label="能力分类">
        <p v-if="visiblePlatforms.length" class="nav-heading">音乐平台</p>
        <button
          v-for="group in visiblePlatforms"
          :key="group.key"
          type="button"
          :class="{ active: activeSource === group.key }"
          :aria-pressed="activeSource === group.key"
          @click="selectSource(group.key)"
        >
          <span>{{ group.name }}</span
          ><small>{{ group.rows.length }}</small>
        </button>
        <p v-if="visibleContributions.length" class="nav-heading">插件扩展</p>
        <button
          v-for="group in visibleContributions"
          :key="group.key"
          type="button"
          :class="{ active: activeSource === group.key }"
          :aria-pressed="activeSource === group.key"
          @click="selectSource(group.key)"
        >
          <span>{{ group.name }}</span
          ><small>{{ group.rows.length }}</small>
        </button>
      </aside>
      <section class="routing-group">
        <Transition :name="sourceTransitionName" mode="out-in">
          <div :key="activeSource" class="routing-group-stage">
            <div class="routing-group-title">
              <strong>{{ selectedUIGroup?.name || selectedGroup?.name }}</strong>
              <span>{{ selectedUIGroup?.rows.length ?? selectedGroup?.rows.length }} 项功能</span>
            </div>
            <div
              ref="rowsViewport"
              class="routing-rows"
              tabindex="0"
              aria-label="功能分配列表"
              @scroll="rememberRowsScroll"
            >
              <template v-if="!selectedUIGroup">
                <div
                  v-for="(row, idx) in selectedGroup?.rows || []"
                  :key="row.key"
                  class="routing-row"
                  :style="{ '--row-idx': idx }"
                >
                  <div class="routing-copy">
                    <span>{{ row.label }}</span
                    ><small>{{ row.description }}</small>
                  </div>
                  <t-select
                    v-if="row.selectable"
                    :value="selection(row.key)"
                    :options="options(row)"
                    class="routing-select"
                    @change="(value) => changeCapability(row, String(value || ''))"
                  />
                  <div v-else class="routing-provider">
                    <span>{{
                      row.implementations.map((item) => item.descriptor.name).join('、')
                    }}</span>
                    <small>已注册 · 当前未接入统一分配</small>
                  </div>
                </div>
              </template>
              <template v-else>
                <div
                  v-for="(row, idx) in selectedUIGroup.rows"
                  :key="row.key"
                  class="routing-row"
                  :style="{ '--row-idx': idx }"
                >
                  <div class="routing-copy">
                    <span>{{ row.label }}</span
                    ><small>{{ row.description }}</small>
                  </div>
                  <t-select
                    v-if="row.selectable && row.implementations.length > 1"
                    :value="uiSelection(row)"
                    :options="uiOptions(row)"
                    class="routing-select"
                    @change="(value) => changeUI(row, String(value || ''))"
                  />
                  <div v-else class="routing-provider">
                    <span>{{ row.implementations[0].descriptor.name }}</span>
                    <small>
                      {{ row.status }}
                    </small>
                  </div>
                </div>
              </template>
            </div>
          </div>
        </Transition>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, nextTick, onActivated, onDeactivated } from 'vue'
import { LocalUserDetailStore } from '@renderer/store/LocalUserDetail'
import {
  activePluginContributions,
  selectCapabilityImplementation,
  selectUIImplementation
} from '@renderer/services/pluginState'
import { MessagePlugin } from '@renderer/plugin/notifications'
import { describePluginCapability } from '@renderer/utils/pluginCapabilityLabels'
import { isRoutablePluginCapability } from '@common/pluginCapabilities'
import {
  getPluginContributionGroups,
  type CatalogPlugin,
  type ContributionRow
} from '@renderer/utils/pluginContributionCatalog'

const store = LocalUserDetailStore()
const enabledPlugins = activePluginContributions
const uiGroups = computed(() => getPluginContributionGroups(enabledPlugins.value))

interface Row {
  key: string
  source: string
  capability: string
  label: string
  description: string
  selectable: boolean
  implementations: CatalogPlugin[]
}

const rows = computed<Row[]>(() => {
  const byKey = new Map<string, Row>()
  for (const plugin of enabledPlugins.value) {
    const providers = new Set<string>([
      ...(plugin.descriptor.providers ?? []).map((provider: any) => provider.id),
      ...Object.keys(plugin.providerMethods ?? {})
    ])
    for (const source of providers) {
      const capabilities = [
        ...(plugin.providerMethods?.[source] ?? []),
        ...(plugin.actionIds ?? [])
          .map((action: string) => `action:${action}`)
          .filter(isRoutablePluginCapability)
      ]
      for (const capability of new Set(capabilities)) {
        const key = `${source}:${capability}`
        const { label, description } = describePluginCapability(capability, plugin.descriptor)
        const row: Row = byKey.get(key) ?? {
          key,
          source,
          capability,
          label,
          description,
          selectable: isRoutablePluginCapability(capability),
          implementations: []
        }
        row.implementations.push(plugin)
        byKey.set(key, row)
      }
    }
  }
  return [...byKey.values()]
})

type RowGroup<T> = { key: string; name: string; rows: T[] }

const groupedRows = computed(() => {
  const result = new Map<string, RowGroup<Row>>()
  for (const row of rows.value) {
    const provider = row.implementations[0]?.descriptor.providers?.find(
      (item: any) => item.id === row.source
    )
    const group: RowGroup<Row> = result.get(row.source) ?? {
      key: 'platform:' + row.source,
      name: provider?.name || row.source,
      rows: []
    }
    group.rows.push(row)
    result.set(row.source, group)
  }
  return [...result.values()]
})
const search = ref('')
const query = computed(() => search.value.trim().toLowerCase())
type SearchableRow = Pick<Row, 'label' | 'description' | 'implementations'> & {
  capability?: string
  source?: string
  status?: string
  declarations?: { id: string }[]
}
function matchingGroups<T extends SearchableRow>(groups: RowGroup<T>[]) {
  const term = query.value
  if (!term) return groups
  return groups.flatMap((group) => {
    if (group.name.toLowerCase().includes(term)) return [group]
    const rows = group.rows.filter((row) =>
      [
        row.label,
        row.description,
        row.capability,
        row.source,
        row.status,
        ...row.implementations.flatMap((plugin) => [plugin.descriptor.name, plugin.descriptor.id]),
        ...(row.declarations ?? []).map((declaration) => declaration.id)
      ].some((value) => value?.toLowerCase().includes(term))
    )
    return rows.length ? [{ ...group, rows }] : []
  })
}
const visiblePlatforms = computed(() => matchingGroups(groupedRows.value))
const visibleContributions = computed(() => matchingGroups(uiGroups.value))
const activeSource = ref('')
const rowsViewport = ref<HTMLElement>()
const sourceScroll = new Map<string, number>()
let rowsActive = true
function rememberRowsScroll() {
  if (rowsActive) sourceScroll.set(activeSource.value, rowsViewport.value?.scrollTop ?? 0)
}
onDeactivated(() => {
  rowsActive = false
})
onActivated(async () => {
  rowsActive = false
  await nextTick()
  if (rowsViewport.value) rowsViewport.value.scrollTop = sourceScroll.get(activeSource.value) ?? 0
  rowsActive = true
})
const sourceDir = ref<'down' | 'up'>('down')
const sourceTransitionName = computed(() =>
  sourceDir.value === 'down' ? 'routing-slide-down' : 'routing-slide-up'
)

async function selectSource(source: string) {
  if (source === activeSource.value) return
  const allKeys = [
    ...visiblePlatforms.value.map((g) => g.key),
    ...visibleContributions.value.map((g) => g.key)
  ]
  const prevIdx = allKeys.indexOf(activeSource.value)
  const nextIdx = allKeys.indexOf(source)
  sourceDir.value = nextIdx >= prevIdx ? 'down' : 'up'

  sourceScroll.set(activeSource.value, rowsViewport.value?.scrollTop ?? 0)
  rowsActive = false
  activeSource.value = source
  await nextTick()
  if (rowsViewport.value) rowsViewport.value.scrollTop = sourceScroll.get(source) ?? 0
  rowsActive = true
}
watch(
  [visiblePlatforms, visibleContributions],
  ([groups, interfaces]) => {
    if (
      !groups.some((group) => group.key === activeSource.value) &&
      !interfaces.some((group) => group.key === activeSource.value)
    )
      activeSource.value = groups[0]?.key || interfaces[0]?.key || ''
  },
  { immediate: true }
)
const selectedGroup = computed(() =>
  visiblePlatforms.value.find((group) => group.key === activeSource.value)
)
const selectedUIGroup = computed(() =>
  visibleContributions.value.find((group) => group.key === activeSource.value)
)

const options = (row: Row) => {
  const sourceOwnerId = store.userInfo.sourcePluginMap?.[row.source]
  const sourceOwner = enabledPlugins.value.find(
    (item) =>
      item.pluginId === sourceOwnerId &&
      item.descriptor.providers?.some((provider: any) => provider.id === row.source)
  )
  const automatic = sourceOwner
    ? (row.implementations.find((item) => item.pluginId === sourceOwner.pluginId) ??
      row.implementations[0])
    : row.implementations[0]
  return [
    { label: `自动（${automatic?.descriptor.name || '当前音源未提供'}）`, value: '' },
    ...row.implementations.map((item) => ({ label: item.descriptor.name, value: item.pluginId }))
  ]
}
const selection = (key: string) => store.userInfo.capabilityPluginMap?.[key] || ''
async function changeCapability(row: Row, pluginId: string) {
  try {
    await selectCapabilityImplementation(row.source, row.capability, pluginId || null)
  } catch (error: any) {
    MessagePlugin.error(error?.message || '切换能力实现失败')
  }
}

const uiOptions = (row: ContributionRow) => {
  let automatic = row.implementations[0]
  if (row.key === 'home:playlists' || row.key === 'home:charts') {
    const currentSource = store.userInfo.selectSources || ''
    const capability = row.key === 'home:playlists' ? 'playlists.browse' : 'charts.list'
    const preferredId =
      (currentSource && store.userInfo.capabilityPluginMap?.[`${currentSource}:${capability}`]) ||
      (currentSource && store.userInfo.sourcePluginMap?.[currentSource])
    automatic =
      row.implementations.find((item) => item.pluginId === preferredId) ?? row.implementations[0]
  }
  return [
    { label: `自动（${automatic.descriptor.name}）`, value: '' },
    ...row.implementations.map((item) => ({ label: item.descriptor.name, value: item.pluginId }))
  ]
}
const uiSelection = (row: ContributionRow) => store.userInfo.uiPluginMap?.[row.key] || ''
function changeUI(row: ContributionRow, pluginId: string) {
  selectUIImplementation(row.key, pluginId || null)
}
</script>

<style scoped lang="scss">
.routing-panel {
  container: plugin-routing / inline-size;
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 30px 28px 24px;
  max-width: 1120px;
  margin-inline: auto;
}
.routing-group,
.routing-empty {
  border: 1px solid var(--td-component-border);
  border-radius: 8px;
  background: var(--td-bg-color-container);
}
.routing-intro {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 0 2px 10px;
  h3,
  p {
    margin: 0;
  }
  p {
    margin-top: 6px;
    color: var(--td-text-color-secondary);
    font-size: 13px;
  }
}
.routing-empty {
  padding: 32px;
  text-align: center;
  color: var(--td-text-color-secondary);
}
.routing-layout {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  display: grid;
  grid-template-columns: 180px minmax(0, 1fr);
  gap: 12px;
  align-items: stretch;
}
.routing-nav {
  align-content: start;
  overflow-y: auto;
  min-height: 0;
  overscroll-behavior: contain;
  display: grid;
  gap: 4px;
  padding: 6px;
  border: 1px solid var(--td-component-border);
  border-radius: 8px;
  background: var(--td-bg-color-container);
  button {
    display: flex;
    justify-content: space-between;
    align-items: center;
    min-height: 38px;
    padding: 0 10px;
    border: 0;
    border-radius: 6px;
    color: var(--td-text-color-secondary);
    background: transparent;
    cursor: pointer;
    transition:
      background-color 0.18s ease,
      color 0.18s ease,
      transform 0.18s cubic-bezier(0.34, 1.56, 0.64, 1);

    &:hover:not(.active) {
      background: var(--td-bg-color-container-hover);
      transform: translateX(2px);
    }

    &:active {
      transform: scale(0.98);
    }

    &.active {
      color: var(--td-brand-color-7);
      background: var(--td-brand-color-1);
      font-weight: 600;
    }
    small {
      color: var(--td-text-color-placeholder);
    }
  }
}
.routing-group {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-height: 0;
}
.routing-group-stage {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.routing-slide-down-enter-active,
.routing-slide-up-enter-active {
  transition:
    opacity 0.22s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.25s cubic-bezier(0.16, 1, 0.3, 1);
}
.routing-slide-down-leave-active,
.routing-slide-up-leave-active {
  transition:
    opacity 0.11s ease-in,
    transform 0.12s ease-in;
}
.routing-slide-down-enter-from {
  opacity: 0;
  transform: translateY(10px);
}
.routing-slide-down-leave-to {
  opacity: 0;
  transform: translateY(-7px);
}
.routing-slide-up-enter-from {
  opacity: 0;
  transform: translateY(-10px);
}
.routing-slide-up-leave-to {
  opacity: 0;
  transform: translateY(7px);
}
.routing-search {
  width: min(100%, 228px);
}
.nav-heading {
  margin: 8px 10px 2px;
  font: var(--td-font-body-small);
  color: var(--td-text-color-secondary);
}
.routing-rows {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}
.routing-group-title {
  flex-shrink: 0;
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
  padding: 13px 16px;
  border-bottom: 1px solid var(--td-component-stroke);
  span {
    color: var(--td-text-color-placeholder);
    font-size: 12px;
  }
}
.routing-row {
  display: grid;
  grid-template-columns: minmax(180px, 1fr) minmax(220px, 320px);
  align-items: center;
  gap: 20px;
  min-height: 64px;
  padding: 10px 16px;
  & + & {
    border-top: 1px solid var(--td-component-stroke);
  }
}
.routing-copy {
  min-width: 0;
  overflow-wrap: anywhere;
  display: flex;
  flex-direction: column;
  gap: 3px;
  small {
    color: var(--td-text-color-secondary);
  }
}
.routing-select {
  width: 100%;
}
.routing-provider {
  min-width: 0;
  overflow-wrap: anywhere;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 0 10px;
  small {
    color: var(--td-text-color-secondary);
  }
}
@container plugin-routing (max-width: 720px) {
  .routing-layout {
    grid-template-columns: 1fr;
    grid-template-rows: auto minmax(0, 1fr);
  }
  .routing-nav {
    display: flex;
    overflow-x: auto;
    overflow-y: hidden;
    .nav-heading {
      display: none;
    }
    button {
      flex-shrink: 0;
      gap: 12px;
    }
  }
  .routing-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }
  .routing-provider {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 8px;
    padding: 0;
    color: var(--td-text-color-secondary);
    font-size: 13px;
  }
}
@media (max-width: 720px) {
  .routing-panel {
    padding: 22px 16px 16px;
  }
}
</style>
