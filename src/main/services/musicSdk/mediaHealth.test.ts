import { expect, it, jest } from '@jest/globals'
import { Readable } from 'node:stream'
import type { MusicItem } from '@common/musicItem'
import { requestNetworkStream } from '@shiqianjiang/ceru-plugin-core/network'
import { probeResolvedMedia } from './mediaHealth'

jest.mock('@shiqianjiang/ceru-plugin-core/network', () => ({ requestNetworkStream: jest.fn() }))
const request = jest.mocked(requestNetworkStream)
const song = { interval: '03:15' } as MusicItem
const url = 'https://example.invalid/song'
function respond(status: number, headers: Record<string, string>, buffer: Buffer) {
  const body = Readable.from([buffer])
  request.mockResolvedValueOnce({ status, headers, body } as Awaited<ReturnType<typeof requestNetworkStream>>)
  return body
}

it('checks the exact FLAC sample count on a partial response and releases the stream', async () => {
  const frame = Buffer.alloc(42)
  frame.write('fLaC')
  frame.writeUIntBE(34, 5, 3)
  frame.writeUIntBE(48000 << 4, 18, 3)
  frame.writeUInt32BE(7 * 48000, 22)
  const body = respond(206, { 'content-length': '42' }, frame)
  await expect(probeResolvedMedia(url, song)).rejects.toThrow('7.0 秒')
  expect(body.destroyed).toBe(true)
  respond(206, {}, frame)
  await expect(probeResolvedMedia(url, { ...song, interval: '00:07' })).resolves.toBeUndefined()
})

it('rejects an empty file and an HTML error document served as success', async () => {
  respond(200, { 'content-length': '0' }, Buffer.alloc(0))
  await expect(probeResolvedMedia(url, song)).rejects.toThrow('空文件')
  respond(200, { 'content-type': 'text/html; charset=utf-8' }, Buffer.from('<html>'))
  await expect(probeResolvedMedia(url, song)).rejects.toThrow('网页')
})

it('leaves verification to playback when a range request fails or times out', async () => {
  const body = respond(416, {}, Buffer.alloc(0))
  await expect(probeResolvedMedia(url, song)).resolves.toBeUndefined()
  expect(body.destroyed).toBe(true)
  request.mockRejectedValueOnce(new Error('timeout'))
  await expect(probeResolvedMedia(url, song)).resolves.toBeUndefined()
})

it('releases playback after 1.5 seconds even when DNS resolution is still pending', async () => {
  jest.useFakeTimers()
  try {
    request.mockImplementationOnce(() => new Promise(() => {}))
    const probe = probeResolvedMedia(url, song)
    await jest.advanceTimersByTimeAsync(1500)
    await expect(probe).resolves.toBeUndefined()
    expect(request.mock.lastCall?.[2].aborted).toBe(true)
  } finally {
    jest.useRealTimers()
  }
})
