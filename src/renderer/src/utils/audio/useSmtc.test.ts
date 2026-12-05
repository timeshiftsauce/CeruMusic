//@ts-nocheck
jest.mock('@renderer/store', () => ({
  usePlaySettingStore: () => ({ getSmtcHiresCover: false })
}))

jest.mock('@renderer/services/desktopBridge', () => ({
  desktopBridge: {
    api: {
      emi: {
        isAvailable: jest.fn(),
        updateMetadata: jest.fn(),
        updatePlaybackStatus: jest.fn(),
        onMediaEvent: jest.fn(() => () => {})
      }
    }
  }
}))

describe('useSmtc native probe recovery', () => {
  beforeEach(() => {
    jest.resetModules()
    globalThis.window = {}
  })

  afterEach(() => {
    delete globalThis.window
  })

  function loadSubject() {
    const { desktopBridge } = require('@renderer/services/desktopBridge')
    const controller = require('./useSmtc').default
    return { controller, emi: desktopBridge.api.emi }
  }

  function fakeAudio() {
    return {
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      paused: true,
      duration: 0,
      currentTime: 0
    }
  }

  it('toggles from the current playback state and preserves explicit Play and Pause', async () => {
    const { controller, emi } = loadSubject()
    emi.isAvailable.mockResolvedValue(true)
    const callbacks = { play: jest.fn(), pause: jest.fn(), playPrevious: jest.fn(), playNext: jest.fn() }
    controller.init(fakeAudio(), callbacks)
    await new Promise(resolve => setTimeout(resolve, 0))
    const dispatch = emi.onMediaEvent.mock.calls[0][0]
    controller.updatePlaybackState('playing')
    dispatch({ type: 'TogglePlayPause' })
    expect(callbacks.pause).toHaveBeenCalledTimes(1)
    dispatch({ type: 'Play' })
    controller.updatePlaybackState('paused')
    dispatch({ type: 'TogglePlayPause' })
    expect(callbacks.play).toHaveBeenCalledTimes(2)
    dispatch({ type: 'Pause' })
    expect(callbacks.pause).toHaveBeenCalledTimes(2)
  })

  it('retries a failed startup probe on the next metadata update', async () => {
    const { controller, emi } = loadSubject()
    emi.isAvailable.mockRejectedValueOnce(new Error("No handler registered for 'emi:is-available'"))

    controller.init(fakeAudio(), {
      play: jest.fn(),
      pause: jest.fn(),
      playPrevious: jest.fn(),
      playNext: jest.fn()
    })
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(emi.isAvailable).toHaveBeenCalledTimes(1)
    expect(controller.isNativeActive).toBe(false)

    emi.isAvailable.mockResolvedValueOnce(true)
    controller.updateMetadata({
      title: '测试歌曲',
      artist: '测试歌手',
      album: '测试专辑',
      artworkUrl: ''
    })
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(emi.isAvailable).toHaveBeenCalledTimes(2)
    expect(controller.isNativeActive).toBe(true)
    expect(emi.updateMetadata).toHaveBeenCalledWith(
      expect.objectContaining({ songName: '测试歌曲', authorName: '测试歌手' })
    )
  })
})
