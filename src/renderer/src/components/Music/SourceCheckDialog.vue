<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton, NEmpty, NModal, NProgress, NScrollbar, NSpace, NTag } from 'naive-ui'
import type { MusicItem } from '@common/musicItem'
import { planSourceSwaps, type SourceSwap } from '@common/playlistSourceSwaps'
import { MessagePlugin } from '@renderer/plugin/notifications'
import { desktopBridge } from '@renderer/services/desktopBridge'
import { usePlaylistSourceCheck } from '@renderer/composables/usePlaylistSourceCheck'
import type { SongCheckResult } from '@renderer/utils/audio/playlistSourceCheck'
import { probeErrorLabel } from '@renderer/utils/audio/playlistSourceCheck'

const props = defineProps<{
  show: boolean
  playlistId: string
  playlistTitle: string
  songs: MusicItem[]
}>()

const emit = defineEmits<{
  (event: 'update:show', value: boolean): void
  (event: 'applied', songs: MusicItem[]): void
}>()

const check = usePlaylistSourceCheck(4)
const phase = check.phase
const progress = check.progress
const results = check.results

const appliedKeys = ref<Set<string>>(new Set())
const undoSnapshot = ref<MusicItem[] | null>(null)

watch(
  () => props.show,
  (show, previous) => {
    if (show && !previous) {
      appliedKeys.value = new Set()
      undoSnapshot.value = null
      const checkable = props.songs.filter(
        (song) => (song.pluginResource?.providerId || song.source) !== 'local'
      )
      void check.run(checkable)
    }
    if (!show && phase.value === 'running') check.cancel()
  }
)

function close() {
  emit('update:show', false)
}

const switchable = computed(() =>
  results.value.filter((result) => result.verdict === 'switch' && result.decision?.choice)
)
const unsuitable = computed(() =>
  results.value.filter((result) => result.verdict === 'unsuitable' && !result.skipped)
)
const kept = computed(() =>
  results.value.filter((result) => result.verdict === 'keep' && !result.skipped)
)
const locals = computed(() => results.value.filter((result) => result.skipped))
const pendingSwitches = computed(() =>
  switchable.value.filter((result) => !appliedKeys.value.has(result.key))
)

const progressPercent = computed(() => {
  const { done, total } = progress.value
  return total ? Math.round((done / total) * 100) : 0
})

function fmtLatency(milliseconds?: number) {
  return typeof milliseconds === 'number' && Number.isFinite(milliseconds)
    ? `${Math.round(milliseconds)}ms`
    : '-'
}

function sourceName(result: SongCheckResult, source: string) {
  const choice = result.candidates.find((item) => item.source === source)
  return choice?.provider.sourceName || choice?.provider.source || source
}

function resultTitle(result: SongCheckResult) {
  return `${result.song.name ?? '?'} - ${result.song.singer ?? ''}`
}

function reasonText(result: SongCheckResult) {
  const notes = result.platformNotes?.map((note) => `${note.source}:${note.reason}`) ?? []
  const reason = result.decision?.reason
  const detail =
    reason === 'no_candidates'
      ? '未找到匹配候选'
      : reason === 'all_throttled'
        ? '候选插件均处于限流'
        : reason === 'all_failed'
          ? '候选解析或加载全部失败'
          : ''
  const probeErrors = [
    ...new Set(result.candidates.map((item) => probeErrorLabel(item.probe.error)).filter(Boolean))
  ]
  return [...notes, detail, ...probeErrors].filter(Boolean).join('；')
}

async function writeBack(songs: MusicItem[], swaps: SourceSwap[]) {
  const plan = planSourceSwaps(songs, swaps)
  const applied = plan.outcomes.filter((outcome) => outcome.applied)
  if (!applied.length) {
    MessagePlugin.warning('没有可应用的换源（可能是歌单已有变动）')
    return
  }
  const response = await desktopBridge.api.songList.replaceSongs(props.playlistId, plan.songs)
  if (!response?.success) throw new Error(response?.error || '写回歌单失败')
  undoSnapshot.value = songs
  appliedKeys.value = new Set([...appliedKeys.value, ...applied.map((outcome) => outcome.key)])
  emit('applied', plan.songs)
  MessagePlugin.success(`已为 ${applied.length} 首歌更换音源`)
}

async function currentSongs() {
  try {
    const response = await desktopBridge.api.songList.getSongs(props.playlistId)
    if (response?.success && Array.isArray(response.data) && response.data.length) {
      return structuredClone(response.data) as MusicItem[]
    }
  } catch {
    // 重新拉取失败时退回调用时快照
  }
  return structuredClone(props.songs)
}

function swapsFor(results: SongCheckResult[]) {
  return results
    .filter((result) => result.decision?.choice?.song)
    .map((result) => ({ key: result.key, song: result.decision.choice.song }) as SourceSwap)
}

async function applyAll() {
  try {
    await writeBack(await currentSongs(), swapsFor(pendingSwitches.value))
  } catch (error) {
    MessagePlugin.error((error as Error)?.message || '应用换源失败')
  }
}

async function applyOne(result: SongCheckResult) {
  try {
    await writeBack(await currentSongs(), swapsFor([result]))
  } catch (error) {
    MessagePlugin.error((error as Error)?.message || '应用换源失败')
  }
}

async function undo() {
  if (!undoSnapshot.value) return
  try {
    const response = await desktopBridge.api.songList.replaceSongs(
      props.playlistId,
      undoSnapshot.value
    )
    if (!response?.success) throw new Error(response?.error || '还原歌单失败')
    emit('applied', undoSnapshot.value)
    undoSnapshot.value = null
    appliedKeys.value = new Set()
    MessagePlugin.success('已还原上次换源')
  } catch (error) {
    MessagePlugin.error((error as Error)?.message || '还原失败')
  }
}

function reportText() {
  const lines: string[] = []
  const now = new Date().toLocaleString()
  lines.push('澜音歌单音源体检报告')
  lines.push(`歌单: ${props.playlistTitle || props.playlistId}`)
  lines.push(
    `统计: 共 ${results.value.length} 首 · 可用 ${kept.value.length + locals.value.length} · 建议换源 ${switchable.value.length} · 无合适音源 ${unsuitable.value.length}`
  )
  lines.push(`生成时间: ${now}`)
  lines.push('')
  const section = (title: string, rows: string[]) => {
    if (!rows.length) return
    lines.push(`== ${title} (${rows.length}) ==`)
    lines.push(...rows)
    lines.push('')
  }
  section(
    '无合适音源',
    unsuitable.value.map((result, index) => {
      const reason = reasonText(result)
      return `${index + 1}. ${resultTitle(result)}（原 ${sourceName(result, result.original.source)}）${reason ? ` ${reason}` : ''}`
    })
  )
  section(
    '建议换源',
    switchable.value.map((result, index) => {
      const choice = result.decision.choice
      return `${index + 1}. ${resultTitle(result)}：${sourceName(result, result.original.source)}（${fmtLatency(result.original.latencyMs)}）→ ${sourceName(result, choice.source)}（${fmtLatency(choice.probe.latencyMs)}）`
    })
  )
  section(
    '当前源可用',
    kept.value.map(
      (result, index) =>
        `${index + 1}. ${resultTitle(result)}（${sourceName(result, result.original.source)} ${fmtLatency(result.original.latencyMs)}）`
    )
  )
  return lines.join('\n')
}

async function copyReport() {
  const text = reportText()
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const textarea = document.createElement('textarea')
    textarea.value = text
    document.body.appendChild(textarea)
    textarea.select()
    document.execCommand('copy')
    textarea.remove()
  }
  MessagePlugin.success('报告已复制到剪贴板')
}

const running = computed(() => phase.value === 'running')
const hasResults = computed(
  () => phase.value === 'done' || (phase.value === 'cancelled' && results.value.length)
)
</script>

<template>
  <n-modal
    :show="props.show"
    preset="card"
    title="歌单音源体检"
    style="width: min(940px, 94vw)"
    @update:show="close"
  >
    <div class="check-body">
      <!-- 运行中 -->
      <template v-if="running">
        <n-progress
          type="line"
          :percentage="progressPercent"
          :height="8"
          :border-radius="4"
          :indicator-placement="'inside'"
          processing
        />
        <p class="check-status">
          {{ progress.done }}/{{ progress.total }} · {{ progress.current || '准备中…' }}
        </p>
        <n-space justify="center" class="check-actions">
          <n-button :disabled="phase !== 'running'" @click="check.cancel()">取消检测</n-button>
        </n-space>
      </template>

      <!-- 已完成 / 部分完成 -->
      <template v-else-if="hasResults">
        <n-space class="check-summary" :size="[8, 8]">
          <n-tag type="info" :bordered="false">共 {{ results.length }} 首</n-tag>
          <n-tag type="success" :bordered="false">可用 {{ kept.length + locals.length }}</n-tag>
          <n-tag type="warning" :bordered="false">建议换源 {{ switchable.length }}</n-tag>
          <n-tag type="error" :bordered="false">无合适音源 {{ unsuitable.length }}</n-tag>
          <n-tag v-if="locals.length" :bordered="false">本地歌曲 {{ locals.length }}</n-tag>
        </n-space>

        <n-space class="check-actions" :size="[8, 8]">
          <n-button
            type="primary"
            :disabled="!pendingSwitches.length"
            :loading="false"
            @click="applyAll"
          >
            全部应用建议（{{ pendingSwitches.length }}）
          </n-button>
          <n-button :disabled="!undoSnapshot" @click="undo">撤销上次应用</n-button>
          <n-button @click="copyReport">复制报告</n-button>
          <n-button quaternary @click="close">关闭</n-button>
        </n-space>

        <n-scrollbar style="max-height: 56vh">
          <!-- 无合适音源 -->
          <div v-if="unsuitable.length" class="check-group">
            <h4 class="check-group-title error">无合适音源（{{ unsuitable.length }}）</h4>
            <div v-for="result in unsuitable" :key="'bad' + result.key" class="check-row">
              <div class="check-row-main">
                <span class="check-row-title">{{ resultTitle(result) }}</span>
                <span class="check-row-note">
                  原 {{ sourceName(result, result.original.source) }}
                  <template v-if="reasonText(result)"> · {{ reasonText(result) }}</template>
                </span>
              </div>
            </div>
          </div>

          <!-- 建议换源 -->
          <div v-if="switchable.length" class="check-group">
            <h4 class="check-group-title warning">建议换源（{{ switchable.length }}）</h4>
            <div v-for="result in switchable" :key="'switch' + result.key" class="check-row">
              <div class="check-row-main">
                <span class="check-row-title">{{ resultTitle(result) }}</span>
                <span class="check-row-note">
                  {{ sourceName(result, result.original.source) }}
                  <template v-if="result.original.usable">
                    （{{ fmtLatency(result.original.latencyMs) }}）
                  </template>
                  →
                  {{ sourceName(result, result.decision.choice.source) }}
                  · {{ fmtLatency(result.decision.choice.probe.latencyMs) }}
                  <n-tag
                    v-if="appliedKeys.has(result.key)"
                    size="small"
                    type="success"
                    :bordered="false"
                    class="check-applied"
                  >
                    已应用
                  </n-tag>
                </span>
              </div>
              <n-button
                size="tiny"
                type="info"
                ghost
                :disabled="appliedKeys.has(result.key)"
                @click="applyOne(result)"
              >
                换到这
              </n-button>
            </div>
          </div>

          <!-- 当前源可用 + 本地歌曲 -->
          <div v-if="kept.length + locals.length" class="check-group">
            <h4 class="check-group-title">无需调整（{{ kept.length + locals.length }}）</h4>
            <div v-for="result in locals" :key="'local' + result.key" class="check-row dim">
              <div class="check-row-main">
                <span class="check-row-title">{{ resultTitle(result) }}</span>
                <span class="check-row-note">本地歌曲，跳过</span>
              </div>
            </div>
            <div v-for="result in kept" :key="'keep' + result.key" class="check-row dim">
              <div class="check-row-main">
                <span class="check-row-title">{{ resultTitle(result) }}</span>
                <span class="check-row-note">
                  {{ sourceName(result, result.original.source) }} ·
                  {{ fmtLatency(result.original.latencyMs) }}
                </span>
              </div>
            </div>
          </div>
        </n-scrollbar>
      </template>

      <!-- 空态 -->
      <template v-else>
        <n-empty description="没有可检测的本地/在线歌曲">
          <template #extra>
            <n-button @click="close">关闭</n-button>
          </template>
        </n-empty>
      </template>
    </div>
  </n-modal>
</template>

<style scoped>
.check-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.check-status {
  margin: 8px 0 0;
  color: var(--n-text-color-3, #999);
  font-size: 13px;
}
.check-actions {
  align-self: flex-start;
}
.check-summary {
  flex-wrap: wrap;
}
.check-group {
  margin-bottom: 4px;
}
.check-group-title {
  margin: 12px 0 6px;
  font-size: 14px;
  font-weight: 600;
}
.check-group-title.error {
  color: #d03050;
}
.check-group-title.warning {
  color: #f0a020;
}
.check-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 2px;
  border-bottom: 1px solid rgba(128, 128, 128, 0.15);
}
.check-row.dim {
  opacity: 0.75;
}
.check-row-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.check-row-title {
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.check-row-note {
  font-size: 12px;
  color: var(--n-text-color-3, #999);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.check-applied {
  margin-left: 4px;
}
</style>
