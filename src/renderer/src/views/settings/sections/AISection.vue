<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAgentStore } from '@renderer/store/Agent'
import { useFishWalletStore } from '@renderer/store/FishWallet'
import { formatFishAmount } from '@common/fish/types'
import { openXiaojiangUpgradeGuide } from '@renderer/services/xiaojiangOnboarding'
import FishCurrencyPill from '@renderer/components/fish/FishCurrencyPill.vue'
import AgentModelConfigPanel from '@renderer/components/AI/AgentModelConfigPanel.vue'
import AgentSkillsPanel from '@renderer/components/AI/AgentSkillsPanel.vue'
import AgentToolsPanel from '@renderer/components/AI/AgentToolsPanel.vue'
import ShButton from '@renderer/components/AI/ui/ShButton.vue'
import ShSegmented from '@renderer/components/AI/ui/ShSegmented.vue'
import ShSmoothSize from '@renderer/components/AI/ui/ShSmoothSize.vue'
import ShSwitch from '@renderer/components/AI/ui/ShSwitch.vue'
import '@renderer/components/AI/ui/shadcn.scss'

const route = useRoute()
const router = useRouter()
const agentStore = useAgentStore()
const fishWallet = useFishWalletStore()

const subTab = ref<'skills' | 'safety'>('skills')
const subSlideName = ref<'ap-sub-right' | 'ap-sub-left'>('ap-sub-right')

watch(subTab, (next) => {
  subSlideName.value = next === 'safety' ? 'ap-sub-right' : 'ap-sub-left'
})

const subTabOptions = [
  { value: 'skills', label: '习惯与技能' },
  { value: 'safety', label: '安全保护开关' }
]

watch(
  () => route.query.section,
  (sec) => {
    if (sec === 'ai-tools-manage') {
      subTab.value = 'safety'
    } else if (sec === 'ai-skills-manage') {
      subTab.value = 'skills'
    }
  },
  { immediate: true }
)

onMounted(async () => {
  await agentStore.init(router)
  fishWallet.ensureInitialized()
  void agentStore.refreshSkills()
  void agentStore.refreshTools()
})

function openXiaojiang(): void {
  agentStore.openDrawer('chat', false)
}

async function toggleAiEnabled(enabled: boolean): Promise<void> {
  await agentStore.updateConfig({ enabled })
}
</script>

<template>
  <div class="ap-settings-page">
    <!-- Hero Banner -->
    <section class="ap-hero-banner">
      <div class="hero-left">
        <div class="siri-orb-lg" aria-hidden="true"></div>
        <div class="hero-copy">
          <div class="title-line">
            <h3>小酱</h3>
            <span class="ap-status-dot" :class="{ on: agentStore.isConfigured }">
              {{
                agentStore.config.enabled === false
                  ? '已停用 AI 服务'
                  : agentStore.config.routeMode === 'managed_proxy'
                    ? `澜音官方 · ${fishWallet.signedIn ? `${formatFishAmount(fishWallet.balanceMilli)} 小鱼干` : '未登录'}`
                    : agentStore.isConfigured
                      ? `已就绪 · ${agentStore.currentProviderPreset.label}`
                      : '待连接密钥'
              }}
            </span>
          </div>
          <p>
            点选右上角图标或按 <kbd>Ctrl</kbd> <kbd>J</kbd> 随时呼出，用自然语言搜歌、配歌单、开一起听房间与调音。
          </p>
        </div>
      </div>

      <div style="display: inline-flex; align-items: center; gap: 10px; flex-shrink: 0; flex-wrap: wrap;">
        <FishCurrencyPill
          :amount-text="fishWallet.signedIn ? formatFishAmount(fishWallet.balanceMilli) : '未登录'"
          :unit-label="fishWallet.signedIn ? '小鱼干' : ''"
          compact
          clickable
          @click="fishWallet.openWalletModal()"
        />
        <label style="display: inline-flex; align-items: center; gap: 7px; font-size: 12.5px; color: var(--ap-text-2); cursor: pointer;">
          <span>启用 AI</span>
          <ShSwitch
            :model-value="agentStore.config.enabled !== false"
            @update:model-value="toggleAiEnabled"
          />
        </label>
        <ShButton variant="ghost" @click="openXiaojiangUpgradeGuide()">
          新版特性
        </ShButton>
        <ShButton
          variant="brand"
          :disabled="agentStore.config.enabled === false"
          @click="openXiaojiang"
        >
          {{ agentStore.isConfigured ? '打开小酱' : '立即唤醒' }}
        </ShButton>
      </div>
    </section>

    <!-- Section 1: Connection & Music Preferences -->
    <section id="ai-api-config" class="ap-section-block">
      <div class="section-head">
        <span class="sec-title">连接与听歌偏好</span>
      </div>
      <AgentModelConfigPanel />
    </section>

    <!-- Section 2: Personal Habits & Safety Switches (TOC-compatible anchors + physical sliding segmented control) -->
    <section class="ap-section-block">
      <div id="ai-skills-manage" class="anchor-pin"></div>
      <div id="ai-tools-manage" class="anchor-pin"></div>

      <div class="section-head with-seg">
        <span class="sec-title">个性化与安全保护</span>
        <ShSegmented
          :model-value="subTab"
          :options="subTabOptions"
          size="sm"
          @update:model-value="(v) => (subTab = v as 'skills' | 'safety')"
        />
      </div>

      <ShSmoothSize>
        <Transition :name="subSlideName" mode="out-in">
          <div v-if="subTab === 'skills'" key="skills">
            <AgentSkillsPanel
              @use-example="
                (ex) => {
                  openXiaojiang();
                  agentStore.sendPrompt(ex)
                }
              "
            />
          </div>
          <div v-else key="safety">
            <AgentToolsPanel />
          </div>
        </Transition>
      </ShSmoothSize>
    </section>
  </div>
</template>

<style scoped lang="scss">
.ap-settings-page {
  display: flex;
  flex-direction: column;
  gap: 22px;
  font-family: var(--ap-font);
  animation: apPageIn 0.28s cubic-bezier(0.16, 1, 0.3, 1) both;
}

@keyframes apPageIn {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.ap-hero-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding: 18px 20px;
  border-radius: 14px;
  background: var(--ap-card);
  box-shadow:
    inset 0 0 0 0.5px var(--ap-hairline),
    var(--ap-shadow-card);

  .hero-left {
    display: flex;
    align-items: center;
    gap: 15px;
    flex: 1;
    min-width: 220px;
  }

  .siri-orb-lg {
    width: 44px;
    height: 44px;
    border-radius: 50%;
    flex-shrink: 0;
    background:
      radial-gradient(circle at 32% 28%, rgba(255, 255, 255, 0.92) 0%, rgba(255, 255, 255, 0) 48%),
      conic-gradient(from 120deg, #64d2ff, #007aff, #bf5af2, #ff6482, #5ac8fa, #64d2ff);
    box-shadow:
      0 6px 18px rgba(0, 122, 255, 0.22),
      inset 0 1px 6px rgba(255, 255, 255, 0.75);
  }

  .hero-copy {
    min-width: 0;

    .title-line {
      display: flex;
      align-items: center;
      gap: 9px;

      h3 {
        margin: 0;
        font-size: 16px;
        font-weight: 600;
        letter-spacing: -0.015em;
        color: var(--ap-text);
      }
    }

    p {
      margin: 4px 0 0;
      font-size: 12.5px;
      line-height: 1.5;
      color: var(--ap-text-2);

      kbd {
        padding: 1px 6px;
        border-radius: 5px;
        background: var(--ap-fill-soft);
        box-shadow: inset 0 0 0 0.5px var(--ap-hairline);
        font-size: 11px;
        font-family: var(--ap-font);
        color: var(--ap-text);
      }
    }
  }
}

.ap-status-dot {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--ap-text-2);

  &::before {
    content: '';
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--ap-text-3);
  }

  &.on {
    color: var(--ap-success);
    &::before {
      background: var(--ap-success);
    }
  }
}

.ap-section-block {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 10px;

  .anchor-pin {
    position: absolute;
    top: -12px;
    height: 0;
    pointer-events: none;
  }
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 4px;

  .sec-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--ap-text-2);
    letter-spacing: -0.005em;
  }
}

.ap-sub-right-enter-active,
.ap-sub-left-enter-active {
  transition:
    opacity 0.24s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.28s cubic-bezier(0.16, 1, 0.3, 1);
}
.ap-sub-right-leave-active,
.ap-sub-left-leave-active {
  transition:
    opacity 0.13s ease-in,
    transform 0.14s ease-in;
}
.ap-sub-right-enter-from {
  opacity: 0;
  transform: translateX(14px);
}
.ap-sub-right-leave-to {
  opacity: 0;
  transform: translateX(-10px);
}
.ap-sub-left-enter-from {
  opacity: 0;
  transform: translateX(-14px);
}
.ap-sub-left-leave-to {
  opacity: 0;
  transform: translateX(10px);
}
</style>
