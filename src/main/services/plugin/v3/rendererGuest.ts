import { BrowserWindow, session, type Session } from 'electron'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { rendererGuestResources, type GuestRuntime, type GuestServices } from '@shiqianjiang/ceru-plugin-core/guests'

/** The transport document owns the preload. Imported scripts only run in its cross-origin child. */
export const createRendererGuest: NonNullable<GuestServices['createRendererGuest']> = (rpc, event) => {
  const id = randomUUID()
  const host = 'ceru-plugin://host-' + id
  const guest = 'ceru-plugin://guest-' + id
  let window: BrowserWindow | undefined
  let partition: Session | undefined
  const cancelDownload = (download: Electron.Event) => download.preventDefault()
  let closed = false
  let active = false
  let booted = false
  let second = 0, messages = 0
  const pending = new Map<string, { finish(value?: unknown, error?: Error): void }>()
  const send = (type: string, data: unknown) => {
    if (!closed && window && !window.isDestroyed()) window.webContents.send('guest:deliver', { type, generation: id, data })
  }
  function dispose(reason = '子插件已停止') {
    if (closed) return
    closed = true
    for (const task of [...pending.values()]) task.finish(undefined, Error(reason))
    if (window && !window.isDestroyed()) window.destroy()
    window = undefined
    if (partition) {
      partition.protocol.unhandle('ceru-plugin')
      partition.webRequest.onBeforeRequest(null)
      partition.removeListener('will-download', cancelDownload)
      void Promise.all([guest, host].map(origin => partition!.clearStorageData({ origin }))).catch(() => {})
      partition = undefined
    }
    event('closed', { reason })
  }
  function wait(key: string, begin: () => void, signal?: AbortSignal) {
    return new Promise<any>((resolve, reject) => {
      if (closed || signal?.aborted || pending.has(key) || pending.size >= 32) {
        reject(Error('子插件操作不可用'))
        return
      }
      const finish = (value?: unknown, error?: Error) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', cancel)
        pending.delete(key)
        if (error) reject(error)
        else resolve(value)
      }
      const cancel = () => { send('cancel', { id: key }); finish(undefined, Error('子插件操作已取消或超时')) }
      const timer = setTimeout(cancel, 120000)
      pending.set(key, { finish })
      signal?.addEventListener('abort', cancel, { once: true })
      try { begin() } catch (error) { finish(undefined, error as Error) }
    })
  }
  const runtime: GuestRuntime = {
    async start(artifact, imported) {
      if (!imported || closed || partition) throw Error('缺少可运行的子插件')
      const resources = await rendererGuestResources(artifact, imported, id)
      if (closed) throw Error('子插件已停止')
      const ses = session.fromPartition('ceru-guest-' + imported.id, { cache: false })
      partition = ses
      const documents = new Map<string, [string, string]>([
        [host + '/', ['text/html', '<!doctype html><iframe sandbox="allow-scripts allow-same-origin" src="' + guest + '/"></iframe>']],
        [guest + '/', ['text/html', '<!doctype html><meta charset="utf-8"><script src="/load.js"></script><script src="/runtime.js"></script><script src="/bootstrap.js"></script>']],
        [guest + '/runtime.js', ['text/javascript', resources.runtime]],
        [guest + '/bootstrap.js', ['text/javascript', resources.bootstrap]],
        [guest + '/guest.js', ['text/javascript', resources.script]],
        [guest + '/load.js', ['text/javascript', `addEventListener('message', function boot(event) {
          if (event.source !== parent || event.origin !== ${JSON.stringify(host)} || event.data?.type !== 'load-guest') return
          removeEventListener('message', boot)
          const script = document.createElement('script')
          script.src = '/guest.js'
          document.head.append(script)
        })`]]
      ])
      ses.setPermissionRequestHandler((_wc, _permission, done) => done(false))
      ses.setPermissionCheckHandler(() => false)
      ses.setDevicePermissionHandler(() => false)
      ses.on('will-download', cancelDownload)
      ses.enableNetworkEmulation({ offline: true })
      ses.webRequest.onHeadersReceived(null)
      ses.webRequest.onBeforeRequest((request, done) => done({ cancel: !documents.has(request.url) }))
      ses.protocol.handle('ceru-plugin', req => {
        const file = documents.get(req.url)
        if (req.method !== 'GET' || !file) return new Response(null, { status: 404 })
        return new Response(file[1], { headers: {
          'Content-Type': file[0] + '; charset=utf-8', 'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
          'Content-Security-Policy': req.url === host + '/' ?
            "default-src 'none'; frame-src " + guest + "; base-uri 'none'" :
            "default-src 'none'; script-src 'self'; frame-src 'none'; connect-src 'none'; worker-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'",
        } })
      })
      try {
        // Deny browser networking; all permitted Guest HTTP goes through the Core broker.
        await ses.setProxy({ mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:0', proxyBypassRules: '<-loopback>' })
        if (closed) throw Error('子插件已停止')
        const win = new BrowserWindow({ show: false, webPreferences: {
          session: ses, preload: join(__dirname, '../preload/guest.js'), sandbox: true,
          contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false,
          webSecurity: true, webviewTag: false, disableDialogs: true, devTools: false,
        } })
        window = win
        const contents = win.webContents
        contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
        contents.setWindowOpenHandler(() => ({ action: 'deny' }))
        contents.on('will-navigate', e => e.preventDefault())
        contents.on('will-frame-navigate', e => {
          if (e.url !== guest + '/' || e.isMainFrame || e.frame?.url === guest + '/') e.preventDefault()
        })
        win.once('closed', () => dispose())
        win.on('unresponsive', () => dispose('子插件渲染进程无响应'))
        contents.once('render-process-gone', () => dispose('子插件渲染进程已退出'))
        contents.ipc.on('guest:message', (ipc, message) => {
          if (closed || ipc.senderFrame !== contents.mainFrame || ipc.senderFrame.url !== host + '/' || !message) return
          const now = Math.floor(Date.now() / 1000)
          if (now !== second) { second = now; messages = 0 }
          if (++messages > 1000) return dispose('子插件消息频率超限')
          const { type, data } = message
          if (type === 'ready') { send('init', resources.init); return }
          if (message.generation !== id) return
          if (type === 'bootstrap-ready' && !booted) { booted = true; send('load-guest', {}); return }
          if (type === 'active') { active = true; pending.get('start')?.finish(); return }
          if (type === 'failed') return dispose(String(data?.message ?? '子插件启动失败').slice(0, 500))
          if (type === 'invoke-result') {
            if (data?.id !== 'start') pending.get(data?.id)?.finish(data?.value, data?.error ? Error(String(data.error)) : undefined)
          } else if (type === 'rpc' && typeof data?.id === 'string' && typeof data.method === 'string') {
            void rpc(data.method, data.data).then(value => send('rpc-result', { id: data.id, value }),
              error => send('rpc-result', { id: data.id, error: String(error?.message ?? error) }))
          } else if (['guest-metadata', 'log', 'notify'].includes(type)) {
            try { event(type, data) } catch (error) { dispose(String(error)) }
          }
        })
        await wait('start', () => { void win.loadURL(host + '/').catch(error => dispose(error.message)) })
      } catch (error) { dispose(String(error)); throw error }
    },
    invoke(kind, target, method, args, signal, operationId = randomUUID()) {
      if (!active || kind !== 'guest') return Promise.reject(Error('子插件尚未就绪'))
      return wait(operationId, () => send('invoke', { id: operationId, kind, target, method, args }), signal)
    },
    dispose,
  }
  return runtime
}
