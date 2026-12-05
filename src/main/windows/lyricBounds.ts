import type { Rectangle } from 'electron'

/** Coordinates use Electron display-independent pixels, including negative monitor origins. */
export function visibleLyricBounds(saved: Rectangle, areas: Rectangle[], primary: Rectangle): Rectangle {
  const width = Math.max(440, Math.min(1600, Math.round(saved.width) || 800))
  const height = Math.max(120, Math.min(300, Math.round(saved.height) || 180))
  const { x, y } = saved
  if (Number.isFinite(x) && Number.isFinite(y) && areas.some(area =>
    x < area.x + area.width && x + width > area.x &&
    y < area.y + area.height && y + height > area.y
  )) return { x, y, width, height }

  return {
    x: primary.x + Math.max(0, Math.floor((primary.width - width) / 2)),
    y: primary.y + Math.max(0, primary.height - height - 24),
    width, height
  }
}
