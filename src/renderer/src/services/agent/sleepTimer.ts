import { computed, reactive } from 'vue'
import { ControlAudioStore } from '@renderer/store/ControlAudio'

export interface SleepTimerSnapshot {
  active: boolean
  endsAt: number | null
  remainingSec: number
  stopAfterCurrentTrack: boolean
  fadeOut: boolean
}

const state = reactive({
  active: false,
  endsAt: null as number | null,
  remainingSec: 0,
  stopAfterCurrentTrack: false,
  fadeOut: true
})

let tickTimer: ReturnType<typeof setInterval> | null = null
let unsubEnded: (() => void) | null = null
let fading = false

function clearTimers(): void {
  if (tickTimer) {
    clearInterval(tickTimer)
    tickTimer = null
  }
  if (unsubEnded) {
    unsubEnded()
    unsubEnded = null
  }
  fading = false
}

async function triggerSleepPause(withFade: boolean): Promise<void> {
  if (fading) return
  fading = true
  const audioStore = ControlAudioStore()
  const playback = await import('@renderer/utils/audio/globaPlayList')
  const originalVolume = Math.max(5, Math.round(audioStore.Audio.volume ?? 80))

  try {
    if (withFade && audioStore.Audio.isPlay) {
      const steps = 10
      for (let i = steps - 1; i >= 1; i--) {
        if (!state.active) return
        const nextVol = Math.max(2, Math.round((originalVolume * i) / steps))
        await playback.setVolume(nextVol)
        await new Promise((r) => setTimeout(r, 450))
      }
    }
    await playback.handlePause()
  } finally {
    // Restore user's normal volume after pausing so next session isn't muted
    if (withFade) {
      await playback.setVolume(originalVolume).catch(() => {})
    }
    cancelSleepTimer()
  }
}

export function setSleepTimer(options: {
  minutes?: number
  stopAfterCurrentTrack?: boolean
  fadeOut?: boolean
}): SleepTimerSnapshot {
  clearTimers()
  const minutes = options.minutes && options.minutes > 0 ? Math.min(480, options.minutes) : 0
  const stopAfterCurrent = Boolean(options.stopAfterCurrentTrack)
  const fadeOut = options.fadeOut !== false

  if (minutes <= 0 && !stopAfterCurrent) {
    return cancelSleepTimer()
  }

  state.active = true
  state.fadeOut = fadeOut
  state.stopAfterCurrentTrack = stopAfterCurrent

  if (minutes > 0) {
    const durationMs = Math.round(minutes * 60 * 1000)
    state.endsAt = Date.now() + durationMs
    state.remainingSec = Math.round(durationMs / 1000)
    tickTimer = setInterval(() => {
      if (!state.endsAt) return
      const left = Math.max(0, Math.round((state.endsAt - Date.now()) / 1000))
      state.remainingSec = left
      if (left <= 0) {
        void triggerSleepPause(state.fadeOut)
      }
    }, 1000)
  } else {
    state.endsAt = null
    state.remainingSec = 0
  }

  if (stopAfterCurrent) {
    const audioStore = ControlAudioStore()
    unsubEnded = audioStore.subscribe('ended', () => {
      setTimeout(() => {
        void triggerSleepPause(false)
      }, 60)
    })
  }

  return getSleepTimerSnapshot()
}

export function cancelSleepTimer(): SleepTimerSnapshot {
  clearTimers()
  state.active = false
  state.endsAt = null
  state.remainingSec = 0
  state.stopAfterCurrentTrack = false
  return getSleepTimerSnapshot()
}

export function getSleepTimerSnapshot(): SleepTimerSnapshot {
  if (state.active && state.endsAt) {
    state.remainingSec = Math.max(0, Math.round((state.endsAt - Date.now()) / 1000))
  }
  return {
    active: state.active,
    endsAt: state.endsAt,
    remainingSec: state.remainingSec,
    stopAfterCurrentTrack: state.stopAfterCurrentTrack,
    fadeOut: state.fadeOut
  }
}

export const sleepTimerStatus = computed<SleepTimerSnapshot>(() => ({
  active: state.active,
  endsAt: state.endsAt,
  remainingSec: state.remainingSec,
  stopAfterCurrentTrack: state.stopAfterCurrentTrack,
  fadeOut: state.fadeOut
}))
