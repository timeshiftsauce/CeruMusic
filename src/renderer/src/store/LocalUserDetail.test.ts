import { createPinia, setActivePinia } from 'pinia'
import { effectScope } from 'vue'
import { LocalUserDetailStore } from './LocalUserDetail'
import { setMusicStorage } from '@renderer/services/musicDataPersistence'

jest.mock('./ControlAudio', () => ({ ControlAudioStore: () => ({ setVolume: jest.fn() }) }))
jest.mock('@renderer/services/musicDataPersistence', () => ({ getMusicStorage: jest.fn(), setMusicStorage: jest.fn() }))

test('source preferences outlive the page that initialized the store', () => {
  setActivePinia(createPinia())
  const store = LocalUserDetailStore(), page = effectScope()
  page.run(() => store.init())
  page.stop()
  const save = jest.mocked(setMusicStorage)
  save.mockClear()
  store.userInfo = { ...store.userInfo, selectSources:'catalog' }
  expect(JSON.parse(save.mock.lastCall![1]).selectSources).toBe('catalog')
  store.$dispose()
  save.mockClear()
  store.userInfo.selectSources = 'local'
  expect(save).not.toHaveBeenCalled()
})

test('play-next moves existing tracks, preserves selection order and never replaces the playing track', () => {
  setActivePinia(createPinia())
  const store = LocalUserDetailStore()
  const song = (id: string) => ({ songmid: id, source: 'local', name: id } as any)
  const [a, b, c, d] = ['a','b','c','d'].map(song)
  store.replaceSongList([a, b, c])
  store.userInfo.lastPlaySongId = 'b'
  expect(store.queueNext([c, a, b, c, d])).toBe(3)
  expect(store.list.map(track => track.songmid)).toEqual(['b', 'c', 'a', 'd'])
  expect(store.nextQueuedSong?.songmid).toBe('c')
  store.consumeQueuedSong(c)
  expect(store.nextQueuedSong?.songmid).toBe('a')
  store.removeSong('a')
  expect(store.nextQueuedSong?.songmid).toBe('d')
  store.replaceSongList([a])
  expect(store.nextQueuedSong).toBeUndefined()
})
