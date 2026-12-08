<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronLeft, Pencil, Play, Plus, Trash2 } from 'lucide-vue-next'
import { useAgentStore } from '@renderer/store/Agent'
import { MessagePlugin } from '@renderer/plugin/notifications'
import type { AgentSkill } from '@common/agent/types'
import ShButton from './ui/ShButton.vue'
import ShInput from './ui/ShInput.vue'
import ShSmoothSize from './ui/ShSmoothSize.vue'
import ShSwitch from './ui/ShSwitch.vue'

const emit = defineEmits<{
  (e: 'use-example', prompt: string): void
}>()

const agentStore = useAgentStore()

const isEditorOpen = ref(false)
const editingId = ref<string | undefined>(undefined)

const formName = ref('')
const formContent = ref('')
const saving = ref(false)

const habitTemplates = [
  {
    label: 'ACG 与日音偏好',
    name: 'ACG 与日音选曲习惯',
    content: '推荐或搜索日系与动漫歌曲时，优先选原唱或原声带 OST 版本，避开低质翻唱与纯伴奏。'
  },
  {
    label: '深夜轻柔助眠',
    name: '深夜轻柔选曲习惯',
    content: '夜晚或睡前推歌时，优先挑选舒缓钢琴、轻爵士或柔和民谣，避免强烈鼓点。'
  },
  {
    label: '古典与爵士鉴赏',
    name: '古典与爵士选曲习惯',
    content: '搜索古典乐与爵士乐时带上代表性演奏家或乐团关键词，锁定经典录音室版本。'
  }
]

const builtinSkills = computed(() => agentStore.skills.filter((s) => s.builtin))
const pluginSkills = computed(() =>
  agentStore.skills.filter((s) => !s.builtin && s.source === 'plugin')
)
const customSkills = computed(() =>
  agentStore.skills.filter((s) => !s.builtin && s.source !== 'plugin')
)

function openCreateEditor(): void {
  editingId.value = undefined
  formName.value = ''
  formContent.value = ''
  isEditorOpen.value = true
}

function openEditSkill(skill: AgentSkill): void {
  editingId.value = skill.id
  formName.value = skill.name
  formContent.value = skill.content
  isEditorOpen.value = true
}

async function handleSave(): Promise<void> {
  if (!formName.value.trim() || !formContent.value.trim()) {
    MessagePlugin.warning('请填写习惯名称和具体要求')
    return
  }
  saving.value = true
  try {
    await agentStore.saveSkill({
      id: editingId.value,
      name: formName.value.trim(),
      description: formContent.value.trim().slice(0, 44),
      alwaysActive: true,
      triggers: [],
      examples: [],
      content: formContent.value.trim(),
      enabled: true
    })
    isEditorOpen.value = false
    MessagePlugin.success('已保存习惯')
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '保存失败')
  } finally {
    saving.value = false
  }
}

async function handleDelete(skill: AgentSkill): Promise<void> {
  try {
    await agentStore.deleteSkill(skill.id)
    MessagePlugin.success(`已移除「${skill.name}」`)
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '移除失败')
  }
}
</script>

<template>
  <ShSmoothSize>
    <Transition name="ap-skill-swap" mode="out-in">
      <!-- Minimalist Apple Sheet Editor -->
      <div v-if="isEditorOpen" key="editor" class="ap-editor-card">
        <div class="ed-bar">
          <button type="button" class="back-link" @click="isEditorOpen = false">
            <ChevronLeft :size="16" />
            <span>返回</span>
          </button>
          <span class="ed-title">{{ editingId ? '编辑习惯' : '添加专属习惯' }}</span>
          <ShButton variant="brand" size="sm" :loading="saving" @click="handleSave">完成</ShButton>
        </div>

        <div v-if="!editingId" class="ed-templates">
          <button
            v-for="tpl in habitTemplates"
            :key="tpl.label"
            type="button"
            class="tpl-chip"
            @click="
              formName = tpl.name;
              formContent = tpl.content
            "
          >
            + {{ tpl.label }}
          </button>
        </div>

        <div class="ed-fields">
          <ShInput v-model="formName" placeholder="习惯名称，例如：偏爱原唱与现场版" />
          <textarea
            v-model="formContent"
            rows="4"
            class="ap-textarea"
            placeholder="用平时说话的方式告诉小酱怎么做，例如：帮我挑歌时优先选原唱版本，不要选 DJ 慢摇或纯伴奏。"
          ></textarea>
        </div>
      </div>

      <!-- macOS Inset Grouped Lists -->
      <div v-else key="list" class="ap-skills">
        <div class="group-head">
          <span>我的专属习惯</span>
          <button type="button" class="add-link" @click="openCreateEditor">
            <Plus :size="13.5" />
            <span>添加习惯</span>
          </button>
        </div>

        <div v-if="customSkills.length > 0" class="ap-inset-card">
          <div v-for="skill in customSkills" :key="skill.id" class="ap-list-row">
            <div class="row-main">
              <div class="r-title">{{ skill.name }}</div>
              <div class="r-desc">{{ skill.content }}</div>
            </div>
            <div class="row-right">
              <button type="button" class="icon-act" title="编辑" @click="openEditSkill(skill)">
                <Pencil :size="13.5" />
              </button>
              <button type="button" class="icon-act danger" title="移除" @click="handleDelete(skill)">
                <Trash2 :size="13.5" />
              </button>
              <ShSwitch
                :model-value="skill.enabled"
                @update:model-value="(v) => agentStore.toggleSkill(skill.id, v)"
              />
            </div>
          </div>
        </div>
        <div v-else class="ap-empty-note">
          尚未添加自定义习惯，点击右上方「添加习惯」可定制小酱的选歌口味。
        </div>

        <template v-if="pluginSkills.length > 0">
          <div class="group-head mt">
            <span>插件扩展技能</span>
          </div>

          <div class="ap-inset-card">
            <div v-for="skill in pluginSkills" :key="skill.id" class="ap-list-row">
              <div class="row-main">
                <div class="r-title-row">
                  <span class="r-title">{{ skill.name }}</span>
                  <span class="r-plugin-badge">{{ skill.pluginName || '扩展插件' }}</span>
                </div>
                <div class="r-desc">{{ skill.description }}</div>
                <div v-if="skill.associatedTools?.length" class="r-tools">
                  <code v-for="toolName in skill.associatedTools.slice(0, 4)" :key="toolName" class="r-tool-chip">
                    {{ toolName }}
                  </code>
                </div>
              </div>
              <div class="row-right">
                <button
                  v-if="skill.examples?.length"
                  type="button"
                  class="try-pill"
                  @click="emit('use-example', skill.examples[0])"
                >
                  <Play :size="10.5" fill="currentColor" />
                  <span>试试</span>
                </button>
                <ShSwitch
                  :model-value="skill.enabled"
                  @update:model-value="(v) => agentStore.toggleSkill(skill.id, v)"
                />
              </div>
            </div>
          </div>
        </template>

        <div class="group-head mt">
          <span>内置技能</span>
        </div>

        <div class="ap-inset-card">
          <div v-for="skill in builtinSkills" :key="skill.id" class="ap-list-row">
            <div class="row-main">
              <div class="r-title">{{ skill.name }}</div>
              <div class="r-desc">{{ skill.description }}</div>
            </div>
            <div class="row-right">
              <button
                v-if="skill.examples?.length"
                type="button"
                class="try-pill"
                @click="emit('use-example', skill.examples[0])"
              >
                <Play :size="10.5" fill="currentColor" />
                <span>试试</span>
              </button>
              <ShSwitch
                :model-value="skill.enabled"
                :disabled="skill.id === 'ceru-core-navigator'"
                @update:model-value="(v) => agentStore.toggleSkill(skill.id, v)"
              />
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </ShSmoothSize>
</template>

<style scoped lang="scss">
.ap-skills {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-family: var(--ap-font);
}

.ap-skill-swap-enter-active,
.ap-skill-swap-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s cubic-bezier(0.32, 0.72, 0, 1);
}
.ap-skill-swap-enter-from {
  opacity: 0;
  transform: translateX(8px);
}
.ap-skill-swap-leave-to {
  opacity: 0;
  transform: translateX(-8px);
}

.group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--ap-text-2);

  &.mt {
    margin-top: 10px;
  }

  .add-link {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    border: 0;
    padding: 2px 6px;
    background: transparent;
    color: var(--ap-accent);
    font-family: var(--ap-font);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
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

.ap-list-row {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 16px;

  &:not(:last-child)::after {
    content: '';
    position: absolute;
    left: 16px;
    right: 0;
    bottom: 0;
    height: 0.5px;
    background: var(--ap-hairline);
  }

  .row-main {
    flex: 1;
    min-width: 0;

    .r-title-row {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .r-title {
      font-size: 13.5px;
      font-weight: 500;
      color: var(--ap-text);
    }

    .r-plugin-badge {
      font-size: 10.5px;
      padding: 1px 7px;
      border-radius: 999px;
      background: var(--ap-accent-soft);
      color: var(--ap-accent);
      font-weight: 500;
    }

    .r-tools {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      margin-top: 5px;
    }

    .r-tool-chip {
      font-size: 10.5px;
      padding: 1px 6px;
      border-radius: 5px;
      background: var(--ap-fill-soft);
      color: var(--ap-text-2);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }

    .r-desc {
      margin-top: 2px;
      font-size: 12px;
      color: var(--ap-text-2);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  .row-right {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }
}

.try-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 0;
  background: var(--ap-fill-soft);
  color: var(--ap-accent);
  font-family: var(--ap-font);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.15s ease;

  &:hover {
    background: var(--ap-accent-soft);
  }
}

.icon-act {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--ap-text-2);
  cursor: pointer;

  &:hover {
    background: var(--ap-fill);
    color: var(--ap-text);
  }

  &.danger:hover {
    color: var(--ap-danger);
  }
}

.ap-empty-note {
  padding: 14px 16px;
  border-radius: 13px;
  background: var(--ap-card);
  box-shadow: inset 0 0 0 0.5px var(--ap-hairline);
  font-size: 12.5px;
  color: var(--ap-text-2);
}

.ap-editor-card {
  padding: 14px 16px 16px;
  border-radius: 14px;
  background: var(--ap-card);
  box-shadow:
    inset 0 0 0 0.5px var(--ap-hairline),
    var(--ap-shadow-card);
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-family: var(--ap-font);

  .ed-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;

    .back-link {
      display: inline-flex;
      align-items: center;
      gap: 1px;
      border: 0;
      padding: 0;
      background: transparent;
      color: var(--ap-accent);
      font-family: var(--ap-font);
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
    }

    .ed-title {
      font-size: 13.5px;
      font-weight: 600;
      color: var(--ap-text);
    }
  }

  .ed-templates {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;

    .tpl-chip {
      padding: 4px 10px;
      border-radius: 999px;
      border: 0;
      background: var(--ap-fill-soft);
      color: var(--ap-text-2);
      font-family: var(--ap-font);
      font-size: 11.5px;
      cursor: pointer;

      &:hover {
        background: var(--ap-accent-soft);
        color: var(--ap-accent);
      }
    }
  }

  .ed-fields {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
}

.ap-textarea {
  width: 100%;
  padding: 10px 13px;
  border-radius: 11px;
  border: 0;
  outline: none;
  resize: vertical;
  background: var(--ap-fill-soft);
  box-shadow: inset 0 0 0 0.5px var(--ap-hairline);
  color: var(--ap-text);
  font-family: var(--ap-font);
  font-size: 13px;
  line-height: 1.55;
  transition:
    background-color 0.18s ease,
    box-shadow 0.18s ease;

  &:focus {
    background: var(--ap-card-solid);
    box-shadow:
      inset 0 0 0 1px var(--ap-accent),
      0 0 0 3px var(--ap-ring);
  }

  &::placeholder {
    color: var(--ap-text-3);
  }
}
</style>
