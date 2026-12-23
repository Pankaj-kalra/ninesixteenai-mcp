/** 75.5 -> "1:15.5", 3700 -> "1:01:40" */
export function formatTime(sec: number, withTenths = false): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const sRaw = sec % 60
  const s = withTenths ? (Math.round(sRaw * 10) / 10).toFixed(1) : String(Math.floor(sRaw))
  const ss = (withTenths ? s.padStart(4, '0') : s.padStart(2, '0'))
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** Parses "75", "1:15", "1:15.5", "0:01:15" into seconds. Returns null if invalid. */
export function parseTime(text: string): number | null {
  const t = text.trim()
  if (!t) return null
  const pieces = t.split(':')
  if (pieces.length > 3) return null
  let total = 0
  for (const p of pieces) {
    if (!/^\d+(\.\d+)?$/.test(p)) return null
    total = total * 60 + parseFloat(p)
  }
  return total
}
