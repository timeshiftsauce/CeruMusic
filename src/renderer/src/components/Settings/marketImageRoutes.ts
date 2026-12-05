export function marketImageRoutes(original: string, nodeId?: string | null): string[] {
  const url = new URL(original)
  if (url.hostname !== 'raw.githubusercontent.com') return [original]
  const parts = url.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:refs\/(?:tags|heads)\/)?([^/]+)\/(.+)$/)
  if (!parts) return [original]
  const cdn =
    'https://cdn.jsdelivr.net/gh/' + parts[1] + '/' + parts[2] + '@' + parts[3] + '/' + parts[4]
  const proxy = nodeId?.startsWith('https://') ? nodeId + '/' + original : ''
  return [...new Set([proxy, nodeId === 'direct' ? original : cdn, cdn, original].filter(Boolean))]
}
