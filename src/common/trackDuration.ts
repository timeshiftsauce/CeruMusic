import { durationMilliseconds, type MusicItem } from '@common/musicItem'

/** Use the decoder's duration before playing. Compressed file size alone cannot identify a clip. */
export function verifyTrackDuration(song: MusicItem, actual: number) {
  if (song.source === 'local' || song.isPreview === true || song.pluginResource?.data?.isPreview === true)
    return
  const expected = durationMilliseconds(song.interval) / 1000
  if (!Number.isFinite(expected) || !Number.isFinite(actual) || actual <= 0 || actual > 15 || expected < 60 || actual * 4 > expected)
    return
  throw new Error(`音源仅返回 ${actual.toFixed(1)} 秒音频，曲目标注为 ${song.interval}，可能是提示音或试听片段。请尝试其他音源。`)
}
