import type { Part, Settings } from './types'
import { parseTime } from './time'

export interface PartsResult {
  parts: Part[]
  errors: string[]
}

/** Works out the list of parts (start/end in seconds) from the split settings. */
export function computeParts(s: Settings, duration: number): PartsResult {
  const errors: string[] = []
  const start = clamp(s.trimStart, 0, duration)
  const end = s.trimEnd == null ? duration : clamp(s.trimEnd, 0, duration)
  if (end - start < 0.5) return { parts: [], errors: ['The trimmed video is too short.'] }

  let spans: Array<[number, number]> = []

  if (s.splitMode === 'none') {
    spans = [[start, end]]
  } else if (s.splitMode === 'parts') {
    const n = Math.max(1, Math.min(100, Math.round(s.partsCount)))
    const len = (end - start) / n
    for (let i = 0; i < n; i++) spans.push([start + i * len, i === n - 1 ? end : start + (i + 1) * len])
  } else if (s.splitMode === 'fixed') {
    const len = Math.max(1, s.partSeconds)
    for (let t = start; t < end - 0.05; t += len) spans.push([t, Math.min(t + len, end)])
    // Short last part rule
    if (spans.length > 1) {
      const last = spans[spans.length - 1]
      if (last[1] - last[0] < s.minLastPart) {
        if (s.lastPartRule === 'merge') {
          spans.pop()
          spans[spans.length - 1][1] = last[1]
        } else if (s.lastPartRule === 'drop') {
          spans.pop()
        }
      }
    }
  } else {
    const lines = s.ranges.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    lines.forEach((line, i) => {
      const m = line.split(/\s*(?:-|–|to)\s*/)
      const a = m.length === 2 ? parseTime(m[0]) : null
      const b = m.length === 2 ? parseTime(m[1]) : null
      if (a == null || b == null) {
        errors.push(`Line ${i + 1}: use the format 0:40 - 1:40`)
      } else if (b <= a) {
        errors.push(`Line ${i + 1}: the end must be after the start`)
      } else if (a >= duration) {
        errors.push(`Line ${i + 1}: starts after the video ends`)
      } else {
        spans.push([a, Math.min(b, duration)])
      }
    })
    if (!lines.length) errors.push('Add at least one time range, e.g. 0:40 - 1:40')
  }

  const parts = spans
    .filter(([a, b]) => b - a >= 0.5)
    .map(([a, b], i) => ({ index: i + 1, start: round2(a), end: round2(b) }))
  return { parts, errors }
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v))
}
function round2(v: number) {
  return Math.round(v * 100) / 100
}

/** "0:12.5 - 1:00" lines for "My times" mode (sorted, exact to 0.1s). */
export function partsToRanges(spans: Array<{ start: number; end: number }>): string {
  return [...spans]
    .sort((a, b) => a.start - b.start)
    .map((p) => `${fmt(p.start)} - ${fmt(p.end)}`)
    .join('\n')
}

function fmt(t: number): string {
  const r = Math.round(t * 10) / 10
  const m = Math.floor(r / 60)
  const s = r - m * 60
  const ss = Number.isInteger(s) ? String(s).padStart(2, '0') : s.toFixed(1).padStart(4, '0')
  return `${m}:${ss}`
}

/** Pieces of the video that are not in any part (trimmed, dropped or gaps). */
export function unusedSegments(parts: Part[], duration: number): Array<{ start: number; end: number }> {
  const sorted = [...parts].sort((a, b) => a.start - b.start)
  const out: Array<{ start: number; end: number }> = []
  let t = 0
  for (const p of sorted) {
    if (p.start - t >= 0.3) out.push({ start: t, end: p.start })
    t = Math.max(t, p.end)
  }
  if (duration - t >= 0.3) out.push({ start: t, end: duration })
  return out
}
