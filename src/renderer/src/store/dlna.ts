import { desktopBridge } from '@renderer/services/desktopBridge'
import { ControlAudioStore } from '@renderer/store/ControlAudio'
import { MessagePlugin } from '@renderer/plugin/notifications'
import { defineStore } from 'pinia'
import { nextTick, ref, watch } from 'vue'
import { waitForAudioReady } from '@renderer/utils/audio/audioHelpers'

interface DlnaDevice {
  location: string
  usn: string
  name: string
  address: string
}

export const useDlnaStore = defineStore('dlna', () => {
  const devices = ref<DlnaDevice[]>([])
  const currentDevice = ref<DlnaDevice | null>(null)
  const isSearching = ref(false)
  const control = ControlAudioStore()
  const { Audio } = control
  const ipc = desktopBridge.electron.ipcRenderer
  let search: Promise<void> | undefined
  function startSearch() {
    if (search) return search
    isSearching.value = true
    search = (async () => {
      await ipc.invoke('dlna:startSearch')
      try {
        await new Promise((resolve) => setTimeout(resolve, 3000))
        const found: DlnaDevice[] = await ipc.invoke('dlna:getDevices')
        const selected = currentDevice.value
        devices.value =
          selected && !found.some((d) => d.location === selected.location)
            ? [...found, selected]
            : found
      } finally {
        await ipc.invoke('dlna:stopSearch')
      }
    })().finally(() => {
      search = undefined
      isSearching.value = false
    })
    return search
  }

  let commands = Promise.resolve()
  let revision = 0
  let generation = 0
  let pending = 0
  let loaded = false
  let playing = false
  let seekOnPlay = false
  let parked = 0
  let confirmSeekUntil = 0
  function enqueue<T>(task: () => Promise<T>) {
    revision++
    pending++
    const result = commands.then(task).finally(() => {
      pending--
    })
    commands = result.then(
      () => {},
      () => {}
    )
    return result
  }
  const localPosition = () => Math.max(0, Audio.audio?.currentTime ?? Audio.currentTime ?? 0)
  async function seekReceiver(seconds: number, location: string) {
    try {
      await ipc.invoke('dlna:seek', seconds, location)
      seekOnPlay = false
      confirmSeekUntil = Date.now() + 4000
    } catch (error) {
      // UPnP 701: some receivers permit Seek only after Play.
      if (playing || !(error instanceof Error) || !/\(701\)/.test(error.message)) throw error
      seekOnPlay = true
    }
  }
  function loadTrack(position: number, handoff = false, restoreLocal?: () => Promise<boolean>) {
    const location = currentDevice.value?.location
    const url = Audio.url
    const epoch = ++generation
    loaded = false
    if (!location || !url) return restoreLocal?.() ?? Promise.resolve()
    return enqueue(async () => {
      if (epoch !== generation) return
      playing = false
      parked = position
      seekOnPlay = false
      confirmSeekUntil = 0
      await ipc.invoke('dlna:play', { location, url })
      if (epoch !== generation) return
      if (restoreLocal && (!(await restoreLocal()) || epoch !== generation)) return
      if (Audio.isPlay) {
        await ipc.invoke('dlna:resume', location)
        playing = true
      }
      if (handoff) parked = localPosition()
      if (parked >= 1) await seekReceiver(parked, location)
      loaded = epoch === generation
    })
  }

  async function disconnect(location: string) {
    if (currentDevice.value?.location !== location) return false
    return enqueue(async () => {
      if (currentDevice.value?.location !== location) return false
      let detached = true
      try {
        detached = await ipc.invoke('dlna:stop', location)
        return detached
      } catch (error) {
        throw Error('已恢复本机输出，未收到设备停止确认：' + (error as Error).message)
      } finally {
        if (detached && currentDevice.value?.location === location) {
          generation++
          currentDevice.value = null
          loaded = false
          playing = false
        }
      }
    })
  }

  async function select(device: DlnaDevice) {
    if (currentDevice.value?.location === device.location && loaded) return
    const previous = currentDevice.value
    if (previous && previous.location !== device.location && !(await disconnect(previous.location)))
      throw Error('投屏设备已变化')
    currentDevice.value = device
    try {
      await loadTrack(localPosition(), true)
    } catch (error) {
      if (currentDevice.value?.location === device.location) await disconnect(device.location)
      throw error
    }
  }

  // setUrl updates Audio.url synchronously. A quality change loads the receiver
  // explicitly so it can restore position and surface failures to the menu.
  let settingQualityUrl = false
  async function replaceQualitySource(url: string, sameTrack: () => boolean, validate?: (duration: number) => void) {
    const audio = Audio.audio
    if (!audio || !sameTrack()) return false
    const previous = Audio.url
    const device = currentDevice.value?.location
    const position = localPosition()
    const resume = Audio.isPlay && !audio.paused
    const current = (source: string) =>
      Audio.url === source &&
      Audio.audio === audio &&
      currentDevice.value?.location === device &&
      sameTrack()

    const install = async (source: string, checkDuration = false) => {
      const reload = Audio.url === source
      Audio.isPlay = false
      audio.pause()
      settingQualityUrl = true
      try {
        control.setUrl(source)
      } finally {
        settingQualityUrl = false
      }
      if (reload) audio.load()
      await loadTrack(position, true, async () => {
        // GlobalAudio calls load() after the src attribute has been patched.
        await nextTick()
        await nextTick()
        if (!current(source)) return false
        if (audio.error) throw Error('音频加载失败')
        await waitForAudioReady(audio)
        if (!current(source)) return false
        if (checkDuration) validate?.(audio.duration)
        const time = Number.isFinite(audio.duration) ? Math.min(position, audio.duration) : position
        audio.currentTime = time
        control.setCurrentTime(time)
        audio.volume = Audio.volume / 100
        if (resume && audio.paused) {
          if (device) {
            await audio.play()
            if (current(source)) Audio.isPlay = !audio.paused
          } else await control.start()
        }
        return current(source)
      })
      return current(source)
    }
    try {
      return await install(url, true)
    } catch (error) {
      if (!current(url)) return false
      if (previous) {
        try {
          await install(previous)
        } catch (restoreError) {
          if (!current(previous)) return false
          audio.pause()
          throw Error(
            `${(error as Error).message}；恢复原音质也失败了：${(restoreError as Error).message}`
          )
        }
      }
      throw error
    }
  }

  watch(
    () => Audio.url,
    () => {
      const location = currentDevice.value?.location
      if (!location || settingQualityUrl) return
      const loading = loadTrack(0)
      const epoch = generation
      void loading.catch(async (error) => {
        if (epoch !== generation) return
        reportError(error)
        await disconnect(location).catch(reportError)
      })
    },
    { flush: 'sync' }
  )

  function reportError(error: unknown) {
    MessagePlugin.warning(
      '投屏设备操作失败：' + (error instanceof Error ? error.message : String(error))
    )
  }
  watch(
    () => Audio.isPlay,
    (requested) => {
      const location = currentDevice.value?.location
      if (!location) return
      const epoch = generation
      const position = localPosition()
      void enqueue(async () => {
        if (!loaded || epoch !== generation || Audio.isPlay !== requested || playing === requested)
          return
        if (requested) {
          await ipc.invoke('dlna:resume', location)
          playing = true
          if (seekOnPlay) {
            await seekReceiver(parked, location)
          } else if (parked >= 2) {
            const remote = await ipc.invoke('dlna:getPosition', location).catch(() => null)
            if (remote == null || Math.abs(remote - parked) > 2) {
              await seekReceiver(parked, location)
            }
          }
        } else {
          await ipc.invoke('dlna:pause', location)
          playing = false
          parked = position
        }
      }).catch(reportError)
    }
  )

  function seek(seconds: number) {
    const location = currentDevice.value?.location
    const epoch = generation
    return enqueue(async () => {
      if (!loaded || epoch !== generation || !location) throw Error('投屏曲目已变化')
      await seekReceiver(seconds, location)
      parked = seconds
      return epoch === generation
    })
  }

  watch(
    () => currentDevice.value?.location,
    (location, _, onCleanup) => {
      if (!location) return
      let reading = false
      const timer = setInterval(async () => {
        if (!loaded || pending || reading || !playing || !Audio.isPlay) return
        const stamp = revision
        reading = true
        try {
          const position = await ipc.invoke('dlna:getPosition', location)
          if (stamp !== revision || !playing || !Audio.isPlay || !Number.isFinite(position)) return
          // A stopped/buffering renderer may temporarily return zero before its clock is ready.
          if (position === 0 && localPosition() > 2) return
          if (Date.now() < confirmSeekUntil && Math.abs(position - localPosition()) > 2) return
          if (Audio.audio && Math.abs(localPosition() - position) > 2)
            Audio.audio.currentTime = position
        } catch {
          /* A missed poll is retried; keep the current clock. */
        } finally {
          reading = false
        }
      }, 1000)
      onCleanup(() => clearInterval(timer))
    }
  )
  watch(
    [() => Audio.audio, () => !!currentDevice.value],
    ([audio, cast], _, onCleanup) => {
      if (!audio || !cast) return
      const muted = audio.muted
      audio.muted = true
      onCleanup(() => {
        audio.muted = muted
      })
    },
    { flush: 'sync' }
  )

  watch(
    () => Audio.volume,
    (volume) => {
      const location = currentDevice.value?.location
      if (location) void ipc.invoke('dlna:setVolume', volume, location).catch(reportError)
    }
  )
  return {
    devices,
    currentDevice,
    isSearching,
    startSearch,
    select,
    disconnect,
    seek,
    replaceQualitySource
  }
})
