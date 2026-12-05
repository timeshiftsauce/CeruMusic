import http from 'node:http'
import { reactive, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { initDlnaService } from './dlna'
import { registerPlaybackRequest } from '../services/plugin/playbackRequests'
import { useDlnaStore } from '@renderer/store/dlna'

const mockHandlers = new Map()
const mockAudio = reactive({
  url: 'https://example.test/一.mp3',
  isPlay: true,
  audio: {
    currentTime: 73.4,
    muted: false,
    paused: false,
    readyState: 4,
    duration: 240,
    pause() {
      this.paused = true
    },
    async play() {
      this.paused = false
    },
    load() {
      this.currentTime = 0
    }
  },
  currentTime: 73.4,
  volume: 80
})
jest.mock('electron', () => ({
  ipcMain: {
    handle: (name, fn) => mockHandlers.set(name, fn)
  }
}))
jest.mock('../services/plugin/media/mediaProtocol', () => ({ isPluginMediaUrl: () => false }))
jest.mock('@renderer/store/ControlAudio', () => ({
  ControlAudioStore: () => ({
    Audio: mockAudio,
    setUrl: (url) => {
      mockAudio.url = url
      mockAudio.audio.currentTime = 0
    },
    setCurrentTime: (time) => {
      mockAudio.currentTime = time
    },
    start: async () => {
      mockAudio.audio.paused = false
      mockAudio.isPlay = true
    }
  })
}))
jest.mock('@renderer/plugin/notifications', () => ({ MessagePlugin: { warning: jest.fn() } }))
jest.mock('@renderer/services/desktopBridge', () => ({
  desktopBridge: {
    electron: {
      ipcRenderer: {
        invoke: async (name, ...args) => mockHandlers.get(name)(null, ...args)
      }
    }
  }
}))

test('hands off the position, seeks and resumes through UPnP without loading the song again', async () => {
  const commands = []
  let relTime = '00:00:00'
  let rejectSeek = false
  let rejectedLoads = 0
  let streamUrl
  const track = Buffer.from('fLaC-lossless-test-0123456789')
  const alternate = Buffer.from('fLaC-alternate-quality-0123456789')
  const seenHeaders = []
  const names = ['SetAVTransportURI', 'Play', 'Pause', 'Seek', 'Stop', 'GetPositionInfo']
  const receiver = http.createServer(async (req, res) => {
    if (req.url.startsWith('/source')) {
      seenHeaders.push(req.headers)
      if (req.url === '/source/redirect') {
        res.writeHead(302, { Location: '/source/bytes' }).end()
        return
      }
      const content = req.url.includes('quality=high') ? alternate : track
      const requested = req.headers.range && /^bytes=(\d+)-(\d*)$/.exec(req.headers.range)
      const start = requested ? Number(requested[1]) : 0
      const end = requested?.[2]
        ? Math.min(content.length - 1, Number(requested[2]))
        : content.length - 1
      if (requested && req.url !== '/source/no-ranges') {
        res
          .writeHead(206, {
            'Content-Type': 'audio/flac',
            'Content-Range': 'bytes ' + start + '-' + end + '/' + content.length,
            'Content-Length': end - start + 1
          })
          .end(content.subarray(start, end + 1))
      } else
        res
          .writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': content.length
          })
          .end(content)
    } else if (req.url === '/device') {
      const services = ['ConnectionManager', 'AVTransport'].map(
        (name) => `<service>
        <serviceType>urn:schemas-upnp-org:service:${name}:1</serviceType>
        <serviceId>urn:upnp-org:serviceId:${name}</serviceId>
        <SCPDURL>/description</SCPDURL><controlURL>/control</controlURL><eventSubURL>/events</eventSubURL>
      </service>`
      )
      res.end('<root><device><serviceList>' + services.join('') + '</serviceList></device></root>')
    } else if (req.url === '/description') {
      const actions = names.map((name) => {
        const outputs = name === 'GetPositionInfo' ? ['RelTime', 'AbsTime'] : []
        const args = outputs.map(
          (field) => '<argument><name>' + field + '</name><direction>out</direction></argument>'
        )
        return (
          '<action><name>' +
          name +
          '</name><argumentList>' +
          args.join('') +
          '</argumentList></action>'
        )
      })
      res.end('<scpd><actionList>' + actions.join('') + '</actionList></scpd>')
    } else {
      const action = String(req.headers.soapaction).split('#')[1].replace('"', '')
      let xml = ''
      for await (const chunk of req) xml += chunk
      if (action === 'SetAVTransportURI' && rejectedLoads > 0) {
        rejectedLoads--
        res
          .writeHead(500)
          .end(
            '<Fault><errorCode>714</errorCode><errorDescription>Illegal MIME-type</errorDescription></Fault>'
          )
        return
      }
      if (action === 'SetAVTransportURI')
        streamUrl = /<CurrentURI>([^<]+)<\/CurrentURI>/.exec(xml)[1]
      if (action === 'Seek') {
        const target = /<Target>([^<]+)<\/Target>/.exec(xml)[1]
        commands.push('Seek ' + target)
        if (rejectSeek) {
          res.statusCode = 500
          res.end(
            '<Fault><errorCode>710</errorCode><errorDescription>Seek mode not supported</errorDescription></Fault>'
          )
          return
        }
        relTime = target
      } else {
        commands.push(action)
        if (action === 'Play') relTime = '00:00:00' // Receiver which loses its clock on Play.
      }
      res.end('<response><RelTime>' + relTime + '</RelTime><AbsTime>00:00:00</AbsTime></response>')
    }
  })
  await new Promise((resolve) => receiver.listen(0, '127.0.0.1', resolve))
  const location = 'http://127.0.0.1:' + receiver.address().port + '/device'
  const device = { location, name: 'Fixture', usn: 'fixture', address: '127.0.0.1' }
  const source = new URL('/source/redirect', location).href
  mockAudio.url = source
  registerPlaybackRequest(source, { 'X-Stream-Test': 'desktop-only' })
  initDlnaService()
  setActivePinia(createPinia())
  const store = useDlnaStore()
  const waitFor = async (check) => {
    for (let i = 0; i < 150 && !check(); i++)
      await new Promise((resolve) => setTimeout(resolve, 10))
    expect(check()).toBe(true)
  }
  try {
    await store.select(device)
    expect(commands).toEqual(['SetAVTransportURI', 'Play', 'Seek 00:01:13'])
    expect(streamUrl).not.toContain('/source')
    expect(new URL(streamUrl).pathname).toMatch(/^\/audio\/.+\.flac$/)
    const firstUrl = streamUrl
    let response = await fetch(streamUrl, { method: 'HEAD' })
    expect(response.headers.get('content-type')).toBe('audio/flac')
    expect(response.headers.get('content-length')).toBe(String(track.length))
    response = await fetch(streamUrl, {
      headers: { Range: 'bytes=4-11', 'X-Receiver-Test': 'ignored' }
    })
    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe('bytes 4-11/' + track.length)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(track.subarray(4, 12))
    expect(seenHeaders.some((headers) => headers['x-stream-test'] === 'desktop-only')).toBe(true)
    expect(seenHeaders.some((headers) => headers['x-receiver-test'])).toBe(false)
    expect((await fetch(streamUrl, { headers: { Range: 'bytes=9000-' } })).status).toBe(416)
    expect(mockAudio.audio.muted).toBe(true)
    expect(await mockHandlers.get('dlna:getPosition')(null, location)).toBe(73)
    mockAudio.isPlay = false
    await nextTick()
    await waitFor(() => commands.includes('Pause'))
    await store.seek(105.75)
    mockAudio.audio.currentTime = 105.75
    mockAudio.isPlay = true
    await nextTick()
    await waitFor(() => commands.filter((x) => x === 'Seek 00:01:45').length === 2)
    expect(commands.filter((x) => x === 'SetAVTransportURI')).toHaveLength(1)
    rejectSeek = true
    await expect(store.seek(120)).rejects.toThrow(/710/)
    rejectSeek = false
    expect(await store.disconnect('stale-location')).toBe(false)
    expect(store.currentDevice?.location).toBe(location)
    mockAudio.url = new URL('/source/no-ranges', location).href
    await waitFor(() => commands.filter((x) => x === 'SetAVTransportURI').length === 2)
    await expect(fetch(firstUrl)).rejects.toThrow()
    response = await fetch(streamUrl, { headers: { Range: 'bytes=-7' } })
    expect(response.status).toBe(206)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(track.subarray(-7))
    response = await fetch(streamUrl)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(track)
    expect(await store.disconnect(location)).toBe(true)
    await expect(fetch(streamUrl)).rejects.toThrow()
    expect(mockAudio.audio.muted).toBe(false)
    expect(commands.at(-1)).toBe('Stop')
    mockAudio.audio.paused = true
    mockAudio.isPlay = false
    mockAudio.audio.currentTime = 64
    await nextTick()
    commands.length = 0
    await store.select(device)
    expect(commands).toEqual(['SetAVTransportURI', 'Seek 00:01:04'])
    const higherQuality = new URL('/source/bytes?quality=high', location).href
    commands.length = 0
    expect(await store.replaceQualitySource(higherQuality, () => true)).toBe(true)
    expect(Buffer.from(await (await fetch(streamUrl)).arrayBuffer())).toEqual(alternate)
    expect(commands).toEqual(['SetAVTransportURI', 'Seek 00:01:04'])
    expect(mockAudio.audio.currentTime).toBe(64)
    expect(mockAudio.isPlay).toBe(false)
    mockAudio.audio.paused = false
    mockAudio.isPlay = true
    await nextTick()
    await waitFor(() => commands.filter((x) => x === 'Seek 00:01:04').length === 2)
    mockAudio.audio.currentTime = 105
    commands.length = 0
    expect(await store.replaceQualitySource(source, () => true)).toBe(true)
    expect(commands).toEqual(['SetAVTransportURI', 'Play', 'Seek 00:01:45'])
    expect(mockAudio.audio.muted).toBe(true)
    rejectedLoads = 1
    await expect(store.replaceQualitySource(higherQuality, () => true)).rejects.toThrow(/714/)
    expect(mockAudio.url).toBe(source)
    expect(mockAudio.isPlay).toBe(true)
    expect(commands.slice(-3)).toEqual(['SetAVTransportURI', 'Play', 'Seek 00:01:45'])
    expect(store.currentDevice.location).toBe(location)
    expect(await store.disconnect(location)).toBe(true)
  } finally {
    store.$dispose()
    await store.disconnect(location).catch(() => {})
    receiver.closeAllConnections()
    await new Promise((resolve) => receiver.close(resolve))
  }
})
