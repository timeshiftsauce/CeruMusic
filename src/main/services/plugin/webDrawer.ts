import { session, webContents, type WebContents } from 'electron'

// A distinct origin for every live session isolates browser storage and DOM access.
const documents = new Map<string, string>()
export function registerSurfaceDocument(id: string, html: string) {
  const url = 'ceru-plugin://' + id + '/view'
  documents.set(url, html)
  return url
}
export function forgetSurfaceDocument(url?: string) {
  if (url && documents.delete(url)) {
    void session.defaultSession.clearStorageData({ origin: url.slice(0, url.lastIndexOf('/')) }).catch(() => {})
  }
}
export function readSurfaceDocument(request: Request) {
  const document = documents.get(request.url)
  if (!document || request.method !== 'GET') return new Response(null, { status: 404 })
  return new Response(document, { headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), display-capture=(), clipboard-read=(), clipboard-write=(), usb=(), serial=(), hid=(), payment=()',
    'Content-Security-Policy': "sandbox allow-scripts allow-same-origin; default-src 'none'; script-src blob: data:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'",
  } })
}
const protectedContents = new WeakSet<WebContents>()
export function protectPluginFrames() {
  for (const contents of webContents.getAllWebContents()) {
    if (contents.session !== session.defaultSession || protectedContents.has(contents)) continue
    protectedContents.add(contents)
    contents.on('will-frame-navigate', event => {
      if (event.isMainFrame) return
      if (event.url.startsWith('ceru-plugin:') || event.frame?.url.startsWith('ceru-plugin:')) {
        const id = event.frame?.name.replace(/^ceru-plugin-surface-/, '')
        if (!id || event.url !== 'ceru-plugin://' + id + '/view' || !documents.has(event.url)) event.preventDefault()
        return
      }
      if (
        (event.frame?.url.startsWith('about:srcdoc') || event.frame?.name.startsWith('ceru-plugin-surface-')) &&
        event.url !== 'about:srcdoc') event.preventDefault()
    })
  }
}
