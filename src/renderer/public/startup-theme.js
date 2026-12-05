// Apply the saved colors before the renderer's first paint.
;(function () {
  if (/^#\/(desktop-lyric|recognition-worker)/.test(location.hash)) return
  try {
    const root = document.documentElement
    const theme = localStorage.getItem('selected-theme') || 'default'
    const saved = localStorage.getItem('dark-mode')
    const dark = saved === null ? matchMedia('(prefers-color-scheme: dark)').matches : saved === 'true'
    if (theme !== 'default') root.setAttribute('theme-mode', theme)
    root.setAttribute('data-theme', dark ? 'dark' : 'light')
    root.style.backgroundColor = dark ? '#242424' : '#ffffff'
    document.addEventListener('DOMContentLoaded', () => root.style.removeProperty('background-color'), { once: true })
  } catch {}
})()
