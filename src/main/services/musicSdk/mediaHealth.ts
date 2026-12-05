import { requestNetworkStream } from '@shiqianjiang/ceru-plugin-core/network'
import { playbackRequestHeaders } from '../plugin/playbackRequests'
import { durationMilliseconds, type MusicItem } from '@common/musicItem'
import { verifyTrackDuration } from '@common/trackDuration'

/** A failed optional range probe is inconclusive. The playback decoder checks the actual stream. */
export async function probeResolvedMedia(address: string, song: MusicItem) {
  if (!/^https?:\/\//i.test(address) || !durationMilliseconds(song.interval)) return
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      inspectMediaPrefix(address, song, controller.signal),
      new Promise<void>(resolve => {
        timer = setTimeout(() => { controller.abort(); resolve() }, 1500)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function inspectMediaPrefix(address: string, song: MusicItem, signal: AbortSignal) {
  const headers = playbackRequestHeaders(address)
  for (const name of Object.keys(headers)) if (name.toLowerCase() === 'range') delete headers[name]
  const result = await requestNetworkStream(
    { url: address, headers: { ...headers, Range: 'bytes=0-255' } }, () => false, signal
  ).catch(() => undefined)
  if (!result) return
  const prefix = Buffer.alloc(256)
  let used = 0
  try {
    if (result.status !== 200 && result.status !== 206) return
    for await (const data of result.body) {
      const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data)
      used += chunk.copy(prefix, used, 0, prefix.length - used)
      if (used === prefix.length) break
    }
  } catch {
    return
  } finally {
    result.body.destroy()
  }
  if (result.status === 200 && !used && result.headers['content-length'] === '0')
    throw Error('音源返回了空文件，请尝试其他音源')
  const type = result.headers['content-type']?.split(';')[0].toLowerCase()
  const text = prefix.toString('utf8', 0, used).trimStart()
  if ((type === 'text/html' && /^(<!doctype html|<html\b)/i.test(text)) ||
      (type === 'application/json' && /^[{\[]/.test(text)))
    throw Error('音源返回了网页或接口响应，未提供音频')
  // The first native FLAC metadata block is STREAMINFO. Its sample count is exact even for VBR.
  if (used >= 42 && prefix.toString('ascii', 0, 4) === 'fLaC' && (prefix[4] & 127) === 0 && prefix.readUIntBE(5, 3) === 34) {
    const sampleRate = prefix.readUIntBE(18, 3) >>> 4
    const samples = (prefix[21] & 15) * 0x100000000 + prefix.readUInt32BE(22)
    if (sampleRate && samples) verifyTrackDuration(song, samples / sampleRate)
  }
}
