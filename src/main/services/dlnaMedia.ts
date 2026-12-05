import { randomUUID } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { type AddressInfo } from 'node:net'
import { extname, isAbsolute } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { requestNetworkStream } from '@shiqianjiang/ceru-plugin-core/network'
import { localMediaPath } from './musicSdk/localSource'
import { isPluginMediaUrl, pluginMedia } from './plugin/media/mediaProtocol'
import { playbackRequestHeaders } from './plugin/playbackRequests'

type Part = { start: number; end: number }
type Stream = { status: number; headers: Record<string, string | undefined>; body: Readable }
type Open = (range: string | undefined, signal: AbortSignal) => Promise<Stream>
const formats: Record<string, string> = {
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  ape: 'audio/ape',
  aif: 'audio/aiff',
  aiff: 'audio/aiff',
  wma: 'audio/x-ms-wma'
}

async function detectAudioType(body: Readable) {
  const header = Buffer.alloc(12)
  let used = 0
  for await (const data of body) {
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data)
    used += chunk.copy(header, used, 0, header.length - used)
    if (used === header.length) break
  }
  const tag = header.toString('latin1')
  if (tag.startsWith('fLaC')) return 'audio/flac'
  if (tag.startsWith('OggS')) return 'audio/ogg'
  if (tag.startsWith('RIFF') && tag.endsWith('WAVE')) return 'audio/wav'
  if (tag.slice(4, 8) === 'ftyp') return 'audio/mp4'
  if (tag.startsWith('ID3')) return 'audio/mpeg'
  if (header[0] === 255 && (header[1] & 0xf6) === 0xf0) return 'audio/aac'
  if (header[0] === 255 && (header[1] & 0xe0) === 0xe0) return 'audio/mpeg'
  return undefined
}

function byteRange(range: string, size: number): Part | undefined {
  const parts = /^bytes=(\d*)-(\d*)$/i.exec(range)
  if (!parts || !size || (!parts[1] && !parts[2])) return
  const start = parts[1] ? Number(parts[1]) : Math.max(0, size - Number(parts[2]))
  const end = Math.min(size - 1, parts[1] && parts[2] ? Number(parts[2]) : size - 1)
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end
    ? { start, end }
    : undefined
}

async function localAddress(location: string) {
  const target = new URL(location)
  const socket = createSocket('udp4')
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject)
      socket.connect(Number(target.port) || 80, target.hostname, resolve)
    })
    return socket.address().address
  } finally {
    socket.close()
  }
}

async function openHttp(
  source: string,
  range: string | undefined,
  signal: AbortSignal
): Promise<Stream> {
  const origin = new URL(source).origin
  const headers = playbackRequestHeaders(source)
  for (const name of Object.keys(headers)) if (name.toLowerCase() === 'range') delete headers[name]
  if (range) headers.Range = range
  return requestNetworkStream(
    { url: source, headers },
    (target) => target.origin === origin,
    signal
  )
}

// A server that ignores Range may still provide a known-length file. Stream only
// the requested interval, with backpressure, and close its upstream at the end.
async function* sliceBody(body: Readable, part: Part) {
  let offset = 0
  for await (const data of body) {
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data)
    const from = Math.max(0, part.start - offset)
    const to = Math.min(chunk.length, part.end + 1 - offset)
    if (to > from) yield chunk.subarray(from, to)
    offset += chunk.length
    if (offset > part.end) return
  }
  if (offset <= part.end) throw Error('音频流提前结束')
}

export async function createDlnaMedia(source: string, location: string) {
  const address = await localAddress(location)
  const lifetime = new AbortController()
  const plugin = isPluginMediaUrl(source)
  const isHttp = /^https?:\/\//i.test(source)
  let file: string | undefined
  let open: Open | undefined
  let size: number | undefined
  let type: string | undefined
  let upstreamRanges = false
  if (plugin || isHttp) {
    open = plugin
      ? (range, signal) => pluginMedia.open(source, range, signal)
      : (range, signal) => openHttp(source, range, signal)
    const probe = await open('bytes=0-11', AbortSignal.timeout(10000))
    try {
      if (![200, 206].includes(probe.status)) throw Error('音源响应 HTTP ' + probe.status)
      const range = /^bytes 0-\d+\/(\d+|\*)$/i.exec(probe.headers['content-range'] || '')
      upstreamRanges = probe.status === 206 && !!range
      const length = upstreamRanges
        ? range?.[1]
        : probe.status === 200
          ? probe.headers['content-length']
          : undefined
      if (length && /^\d+$/.test(length) && Number.isSafeInteger(Number(length)))
        size = Number(length)
      const mime = probe.headers['content-type']?.split(';')[0].trim().toLowerCase()
      type =
        mime?.startsWith('audio/') || mime === 'video/mp4'
          ? mime
          : await detectAudioType(probe.body)
    } finally {
      probe.body.destroy()
    }
  } else {
    file = source.startsWith('ceru-local:')
      ? await localMediaPath(source)
      : source.startsWith('file:')
        ? fileURLToPath(source)
        : source
    if (!file || !isAbsolute(file)) throw Error('本地投屏音频不可用')
    const info = await stat(file)
    if (!info.isFile()) throw Error('投屏曲目不是音频文件')
    size = info.size
  }
  const extension = extname(file ?? new URL(source).pathname)
    .slice(1)
    .toLowerCase()
  const contentType = type || formats[extension] || 'application/octet-stream'
  const suffix = Object.keys(formats).find((ext) => formats[ext] === contentType)
  const path = '/audio/' + randomUUID() + (suffix ? '.' + suffix : '')
  const seekable = size !== undefined || upstreamRanges
  const features = 'DLNA.ORG_OP=' + (seekable ? '01' : '00') + ';DLNA.ORG_CI=0'

  async function serve(req: IncomingMessage, res: ServerResponse) {
    if (req.url !== path) {
      res.writeHead(404).end()
      return
    }
    if (!['HEAD', 'GET'].includes(req.method || '')) {
      res.writeHead(405, { Allow: 'HEAD, GET' }).end()
      return
    }
    const range = req.headers.range
    const part = range && size !== undefined ? byteRange(range, size) : undefined
    if (range && size !== undefined && !part) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end()
      return
    }
    const headers: Record<string, string> = {
      'Content-Type': contentType,
      'Accept-Ranges': seekable ? 'bytes' : 'none',
      'transferMode.dlna.org': 'Streaming',
      'contentFeatures.dlna.org': features
    }
    if (size !== undefined) headers['Content-Length'] = String(size)
    if (part) {
      headers['Content-Range'] = 'bytes ' + part.start + '-' + part.end + '/' + size
      headers['Content-Length'] = String(part.end - part.start + 1)
    }
    if (req.method === 'HEAD') {
      res.writeHead(part ? 206 : 200, headers).end()
      return
    }
    const request = new AbortController()
    const abort = () => request.abort()
    res.once('close', abort)
    const signal = AbortSignal.any([lifetime.signal, request.signal])
    try {
      if (file) {
        res.writeHead(part ? 206 : 200, headers)
        await pipeline(createReadStream(file, { ...part, signal }), res, { signal })
      } else if (open) {
        const upstreamRange = part ? 'bytes=' + part.start + '-' + part.end : range
        const stream = await open(upstreamRanges ? upstreamRange : undefined, signal)
        try {
          if (stream.status === 416) {
            res
              .writeHead(
                416,
                stream.headers['content-range']
                  ? { 'Content-Range': stream.headers['content-range'] }
                  : {}
              )
              .end()
            return
          }
          if (![200, 206].includes(stream.status)) {
            res.writeHead(502).end()
            return
          }
          if (stream.status === 206) {
            if (!range || !stream.headers['content-range']) throw Error('音源返回无效的分段')
            if (part && stream.headers['content-range'].toLowerCase() !== headers['Content-Range'])
              throw Error('音源返回的音频范围与请求不符')
            headers['Content-Range'] = stream.headers['content-range']
            if (stream.headers['content-length'])
              headers['Content-Length'] = stream.headers['content-length']
          }
          res.writeHead(part ? 206 : stream.status, headers)
          await pipeline(
            part && stream.status === 200
              ? Readable.from(sliceBody(stream.body, part))
              : stream.body,
            res,
            { signal }
          )
        } finally {
          stream.body.destroy()
        }
      }
    } finally {
      res.off('close', abort)
    }
  }
  const server = createServer((req, res) => {
    void serve(req, res).catch(() => {
      if (res.headersSent || res.destroyed) res.destroy()
      else res.writeHead(502).end()
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, address, resolve)
  })
  return {
    url: 'http://' + address + ':' + (server.address() as AddressInfo).port + path,
    contentType,
    features,
    close() {
      lifetime.abort()
      server.close()
      server.closeAllConnections()
    }
  }
}
