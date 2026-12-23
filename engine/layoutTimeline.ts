/**
 * Layout changes over time: the video is divided at `layoutCuts` (seconds) and each section has its
 * own layout in `layoutSegs` (one more entry than cuts) and its own framing in `layoutFrames`
 * (crop position, split boxes, fit position…). With no cuts, `layout` and the top-level framing are used everywhere.
 * `layout` always equals the first section's layout.
 */
import { FRAME_KEYS, type FrameKey, type LayoutMode, type SectionFrame, type Settings } from './types'

export const hasLayoutChanges = (s: Settings) => s.layoutCuts.length > 0 && s.layoutSegs.length === s.layoutCuts.length + 1

/** Index of the section that contains time t (a cut belongs to the section it starts). */
export const sectionIndex = (s: Settings, t: number) => {
  if (!hasLayoutChanges(s)) return 0
  let i = 0
  while (i < s.layoutCuts.length && s.layoutCuts[i] <= t + 1e-6) i++
  return i
}

/** The framing settings currently at the top level. */
export function frameOf(s: Settings): SectionFrame {
  const f: SectionFrame = {}
  for (const k of FRAME_KEYS) (f as Record<FrameKey, unknown>)[k] = s[k]
  return f
}

/** Settings for section i: its layout and its own framing. */
export function sectionSettings(s: Settings, i: number): Settings {
  if (!hasLayoutChanges(s)) return s
  const layout = s.layoutSegs[i] ?? s.layout
  const f = s.layoutFrames?.[i]
  if (layout === s.layout && !f) return s
  return f ? { ...s, ...f, layout } : { ...s, layout }
}

/** The layout used at video time t. */
export function layoutAt(s: Settings, t: number): LayoutMode {
  return hasLayoutChanges(s) ? s.layoutSegs[sectionIndex(s, t)] : s.layout
}

/** Settings with the layout and framing used at time t. */
export function withLayoutAt(s: Settings, t: number): Settings {
  return hasLayoutChanges(s) ? sectionSettings(s, sectionIndex(s, t)) : s
}

/** Where a new section would start if "Change at" is pressed at time t (never after the playhead), or null. */
export function changePoint(s: Settings, t: number, duration: number): number | null {
  const c = Math.floor(t * 10 + 1e-6) / 10
  if (c < 0.3 || c > duration - 0.3) return null
  const cuts = hasLayoutChanges(s) ? s.layoutCuts : []
  if (cuts.some((x) => Math.abs(x - c) < 0.3)) return null
  return c
}

/** Starts a new section at time t. It keeps the layout and framing of the section it splits until you change them. */
export function addLayoutChange(s: Settings, t: number, duration: number): Partial<Settings> {
  const c = changePoint(s, t, duration)
  if (c == null) return {}
  const on = hasLayoutChanges(s)
  const cuts = on ? [...s.layoutCuts] : []
  const segs: LayoutMode[] = on ? [...s.layoutSegs] : [s.layout]
  const frames: SectionFrame[] = on ? segs.map((_, i) => ({ ...frameOf(s), ...s.layoutFrames?.[i] })) : [frameOf(s)]
  const i = cuts.filter((x) => x < c).length
  cuts.splice(i, 0, c)
  segs.splice(i + 1, 0, segs[i])
  frames.splice(i + 1, 0, structuredClone(frames[i]))
  return { layoutCuts: cuts, layoutSegs: segs, layoutFrames: frames }
}

/** Removes the change at index `idx`: the later section joins the one before it (and takes its layout and framing). */
export function removeLayoutChange(s: Settings, idx: number): Partial<Settings> {
  if (!hasLayoutChanges(s)) return {}
  const cuts = s.layoutCuts.filter((_, i) => i !== idx)
  const segs = s.layoutSegs.filter((_, i) => i !== idx + 1)
  const frames = s.layoutFrames ? s.layoutFrames.filter((_, i) => i !== idx + 1) : undefined
  if (cuts.length) return { layoutCuts: cuts, layoutSegs: segs, layoutFrames: frames }
  // Back to one layout for the whole video: the remaining section's framing becomes the top-level framing.
  return { layoutCuts: [], layoutSegs: [], layoutFrames: [], layout: segs[0], ...(frames?.[0] ?? {}) }
}

/** Sets the layout of the section that contains time t. */
export function setLayoutAt(s: Settings, t: number, layout: LayoutMode): Partial<Settings> {
  if (!hasLayoutChanges(s)) return { layout }
  const i = sectionIndex(s, t)
  const segs = [...s.layoutSegs]
  segs[i] = layout
  return i === 0 ? { layoutSegs: segs, layout } : { layoutSegs: segs }
}

/**
 * Routes a settings change made while sections exist: layout and framing changes go to the section at time t,
 * everything else to the whole video.
 */
export function patchAt(s: Settings, t: number, patch: Partial<Settings>): Partial<Settings> {
  // Changes to the sections themselves (add / remove / pick a layout) are already complete.
  if (!hasLayoutChanges(s) || 'layoutCuts' in patch || 'layoutSegs' in patch || 'layoutFrames' in patch) return patch
  const i = sectionIndex(s, t)
  const out: Partial<Settings> = { ...patch }
  const fp: SectionFrame = {}
  let framed = false
  for (const k of FRAME_KEYS) {
    if (k in patch) {
      ;(fp as Record<FrameKey, unknown>)[k] = patch[k]
      delete (out as Record<string, unknown>)[k]
      framed = true
    }
  }
  if (framed) {
    const frames = s.layoutSegs.map((_, j) => ({ ...frameOf(s), ...s.layoutFrames?.[j] }))
    frames[i] = { ...frames[i], ...fp }
    out.layoutFrames = frames
    // Section 1 also stays in the top-level framing, which the rest of the app reads as "the default".
    if (i === 0) Object.assign(out, fp)
  }
  if (patch.layout && !('layoutSegs' in patch)) {
    const segs = [...s.layoutSegs]
    segs[i] = patch.layout
    out.layoutSegs = segs
    if (i !== 0) delete out.layout
  }
  return out
}

const sameFrame = (s: Settings, i: number, j: number) => JSON.stringify(s.layoutFrames?.[i] ?? null) === JSON.stringify(s.layoutFrames?.[j] ?? null)

/** Sections (video seconds) with their layout, from `a` to `b`; neighbours with the same layout and framing merged. */
export function layoutSpans(s: Settings, a: number, b: number): Array<{ layout: LayoutMode; a: number; b: number; seg: number }> {
  if (!hasLayoutChanges(s)) return [{ layout: s.layout, a, b, seg: 0 }]
  const edges = [-Infinity, ...s.layoutCuts, Infinity]
  const out: Array<{ layout: LayoutMode; a: number; b: number; seg: number }> = []
  s.layoutSegs.forEach((layout, i) => {
    const x = Math.max(a, edges[i])
    const y = Math.min(b, edges[i + 1])
    if (y - x < 1e-3) return
    const last = out[out.length - 1]
    if (last && last.layout === layout && sameFrame(s, last.seg, i) && Math.abs(last.b - x) < 1e-3) last.b = y
    else out.push({ layout, a: x, b: y, seg: i })
  })
  return out
}
