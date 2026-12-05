import { Client } from 'node-ssdp'
import MediaRendererClient from 'upnp-mediarenderer-client'
import { ipcMain } from 'electron'
import axios from 'axios'
import { createDlnaMedia } from '../services/dlnaMedia'

let ssdpClient: Client | null = null
let devices: Record<string, any> = {}
let currentClient: any = null
function invokeRenderer<T = void>(call: (done: (error?: Error | null, value?: T) => void) => void) {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DLNA 设备响应超时')), 6000)
    const done = (error?: Error | null, value?: T) => {
      clearTimeout(timer)
      if (error) reject(error)
      else resolve(value as T)
    }
    try {
      call(done)
    } catch (error) {
      done(error as Error)
    }
  })
}

let media: Awaited<ReturnType<typeof createDlnaMedia>> | undefined

export function initDlnaService() {
  ipcMain.handle('dlna:startSearch', () => {
    if (ssdpClient) {
      ssdpClient.stop()
      ssdpClient = null
    }

    devices = {}
    const scan = new Client()
    ssdpClient = scan

    ssdpClient.on('response', async (headers: any, statusCode: number, rinfo: any) => {
      if (statusCode === 200) {
        const usn = headers.USN
        if (!usn || devices[usn]) return

        const location = headers.LOCATION
        if (!location || ssdpClient !== scan) return

        let name = headers.SERVER || rinfo.address
        try {
          devices[usn] = { usn, location, address: rinfo.address, name }
          const res = await axios.get(location, { timeout: 1800 })
          const match = res.data.match(/<friendlyName>(.*?)<\/friendlyName>/)
          if (match && match[1]) {
            name = match[1]
          }
        } catch (e) {
          console.error('Failed to get friendly name for DLNA device', location)
        }

        if (ssdpClient !== scan) return
        devices[usn] = {
          usn,
          location,
          address: rinfo.address,
          name
        }
      }
    })

    ssdpClient.search('urn:schemas-upnp-org:device:MediaRenderer:1')
    return true
  })

  ipcMain.handle('dlna:stopSearch', () => {
    if (ssdpClient) {
      ssdpClient.stop()
      ssdpClient = null
    }
    return true
  })

  ipcMain.handle('dlna:getDevices', () => {
    return Object.values(devices)
  })

  ipcMain.handle('dlna:play', async (_, { url, location }) => {
    if (currentClient && currentClient.url !== location) {
      const previous = currentClient
      await invokeRenderer((done) => previous.stop(done))
    }
    const client =
      currentClient?.url === location ? currentClient : new MediaRendererClient(location)
    currentClient = client
    media?.close()
    media = undefined
    const stream = await createDlnaMedia(url, location)
    media = stream
    try {
      await invokeRenderer((done) =>
        client.load(
          stream.url,
          {
            autoplay: false,
            contentType: stream.contentType,
            dlnaFeatures: stream.features,
            metadata: { type: 'audio' }
          },
          done
        )
      )
    } catch (error) {
      stream.close()
      if (media === stream) media = undefined
      throw error
    }
    return true
  })

  for (const [command, action] of [
    ['pause', 'pause'],
    ['resume', 'play']
  ]) {
    ipcMain.handle('dlna:' + command, async (_, location: string) => {
      if (!currentClient || currentClient.url !== location) throw Error('投屏设备已变化')
      await invokeRenderer((done) => currentClient[action](done))
      return true
    })
  }

  ipcMain.handle('dlna:stop', async (_, location: string) => {
    const client = currentClient
    if (!client) return true
    if (client.url !== location) return false
    try {
      await invokeRenderer((done) => client.stop(done))
    } finally {
      if (client === currentClient) {
        currentClient = null
        media?.close()
        media = undefined
      }
    }
    return true
  })

  ipcMain.handle('dlna:seek', async (_, seconds: number, location: string) => {
    if (!currentClient || currentClient.url !== location) throw Error('投屏设备已变化')
    if (!Number.isFinite(seconds) || seconds < 0) throw Error('无效的投屏进度')
    const client = currentClient
    const time = Math.floor(seconds)
    try {
      await invokeRenderer((done) => client.seek(time, done))
    } catch (error) {
      if ((error as { errorCode?: string }).errorCode !== '710') throw error
      const target = [Math.floor(time / 3600), Math.floor(time / 60) % 60, time % 60]
        .map((value) => String(value).padStart(2, '0'))
        .join(':')
      await invokeRenderer((done) =>
        client.callAction(
          'AVTransport',
          'Seek',
          { InstanceID: client.instanceId, Unit: 'ABS_TIME', Target: target },
          done
        )
      )
    }
    return true
  })

  ipcMain.handle('dlna:getVolume', async () => {
    return new Promise((resolve, reject) => {
      if (!currentClient) return resolve(100)
      currentClient.getVolume((err: any, volume: number) => {
        if (err) reject(err)
        else resolve(volume)
      })
    })
  })

  ipcMain.handle('dlna:setVolume', async (_, volume: number, location: string) => {
    return new Promise((resolve, reject) => {
      if (!currentClient) return resolve(false)
      if (currentClient.url !== location) return resolve(false)
      currentClient.setVolume(volume, (err: any) => {
        if (err) reject(err)
        else resolve(true)
      })
    })
  })

  ipcMain.handle('dlna:getPosition', async (_, location: string) => {
    const client = currentClient
    if (!client || client.url !== location) return null
    const result = await invokeRenderer<{ RelTime: string; AbsTime: string }>((done) =>
      client.callAction('AVTransport', 'GetPositionInfo', { InstanceID: client.instanceId }, done)
    )
    // Seek uses REL_TIME. Some receivers always report 00:00:00 for AbsTime.
    for (const value of [result.RelTime, result.AbsTime]) {
      if (!/^\d+:\d{2}:\d{2}(?:\.\d+)?$/.test(value)) continue
      const [h, m, s] = value.split(':').map(Number)
      return h * 3600 + m * 60 + s
    }
    return null
  })
}
