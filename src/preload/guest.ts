import { ipcRenderer } from 'electron'

// Only the trusted, top-level transport document gets this preload.
if (process.isMainFrame) {
  const guestOrigin = 'ceru-plugin://' + location.hostname.replace(/^host-/, 'guest-')
  const target = () => document.querySelector('iframe')?.contentWindow
  window.addEventListener('message', event => {
    if (event.source === target() && event.origin === guestOrigin) {
      const data = event.data
      if (!data || !['ready','active','bootstrap-ready','failed','invoke-result','rpc','guest-metadata','log','notify'].includes(data.type)) return
      try {
        const encoded = JSON.stringify(data)
        if (encoded.length <= 2 * 1024 * 1024) ipcRenderer.send('guest:message', JSON.parse(encoded))
      } catch { /* Only bounded JSON messages cross the IPC boundary. */ }
    }
  })
  ipcRenderer.on('guest:deliver', (_event, message) => target()?.postMessage(message, guestOrigin))
}
