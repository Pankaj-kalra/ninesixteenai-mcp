/**
 * Turns what the AI saw in the video (people and their positions over time) into smooth
 * "camera paths" that the preview and the export both follow.
 *
 * Everything here is plain math on the scan result, so it is fast and runs again instantly
 * when a setting such as zoom changes.
 */
import { regionRect, type Rect } from '../layout'
import type { Region, Settings } from '../types'
import { hasLayoutChanges, sectionSettings } from '../layoutTimeline'

/** One thing the detector found in a frame. Box values are 0..1 of the frame size. */
export interface Det {
  x: number
  y: number
  w: number
  h: number
  score: number
  person: boolean
  /** What the detector says it is ("person", "truck", "car"…). Missing in old scans. */
  kind?: string
  /** Small color fingerprint of the clothes area, used to tell two people apart. */
  hist: number[]
}

export interface Sample {
  t: number
  dets: Det[]
}

export interface Scan {
  /** Video time range that was scanned. */
  start: number
  end: number
  samples: Sample[]
  /** Times where the video jumps to a new shot. */
  cuts: number[]
  srcW: number
  srcH: number
}

/** A piece of path inside one shot. Times are video seconds, cx/cy are 0..1 of the frame. */
export interface TrackSeg {
  start: number
  t: number[]
  cx: number[]
  cy: number[]
  /**
   * Zoom of this shot compared with the panel's own zoom (1 = same). AI sets it per shot, so a
   * wide shot is zoomed in and a close shot is not; the zoom only changes at a shot change.
   */
  zm?: number
}
export interface Track {
  segs: TrackSeg[]
}

export type RegionKey = 'crop' | 'splitTop' | 'splitBottom'
export type AiMotion = Partial<Record<RegionKey, Track>>

// ---------------------------------------------------------------- sampling

function segAt(track: Track, t: number): TrackSeg {
  let seg = track.segs[0]
  for (const s of track.segs) {
    if (s.start <= t) seg = s
    else break
  }
  return seg
}

function lerpSeg(seg: TrackSeg, t: number): { cx: number; cy: number } {
  const ts = seg.t
  const n = ts.length
  if (t <= ts[0]) return { cx: seg.cx[0], cy: seg.cy[0] }
  if (t >= ts[n - 1]) return { cx: seg.cx[n - 1], cy: seg.cy[n - 1] }
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (ts[mid] <= t) lo = mid
    else hi = mid
  }
  const f = (t - ts[lo]) / (ts[hi] - ts[lo] || 1)
  return { cx: seg.cx[lo] + (seg.cx[hi] - seg.cx[lo]) * f, cy: seg.cy[lo] + (seg.cy[hi] - seg.cy[lo]) * f }
}

/** Where the track wants the frame center at video time t (and the shot's zoom factor). */
export function sampleTrack(track: Track, t: number): { cx: number; cy: number; zm: number } {
  const seg = segAt(track, t)
  return { ...lerpSeg(seg, t), zm: seg.zm ?? 1 }
}

/** Largest zoom AI or the user can reach. */
export const MAX_AI_ZOOM = 4
/** A panel's zoom in one shot: its own zoom times the shot's factor. */
export const shotZoom = (zoom: number, zm: number) => Math.min(MAX_AI_ZOOM, Math.max(1, Math.round(zoom * zm * 100) / 100))

/** Settings with the AI-followed regions moved (and zoomed) to where they should be at time t. */
export function settingsAt(s: Settings, motion: AiMotion, t: number): Settings {
  let out = s
  for (const key of Object.keys(motion) as RegionKey[]) {
    const tr = motion[key]
    if (!tr || !tr.segs.length) continue
    const p = sampleTrack(tr, t)
    if (out === s) out = { ...s }
    out[key] = { ...s[key], cx: p.cx, cy: p.cy, zoom: p.zm === 1 ? s[key].zoom : shotZoom(s[key].zoom, p.zm) }
  }
  return out
}

/** Times (inside a..b) where a track's shot zoom changes, with the factor from there on. */
export function zoomSteps(track: Track, a: number, b: number): Array<{ t: number; zm: number }> {
  const out: Array<{ t: number; zm: number }> = [{ t: a, zm: segAt(track, a).zm ?? 1 }]
  for (const sg of track.segs) {
    if (sg.start <= a || sg.start >= b) continue
    const zm = sg.zm ?? 1
    if (Math.abs(zm - out[out.length - 1].zm) > 0.02) out.push({ t: sg.start, zm })
  }
  return out
}

// ---------------------------------------------------------------- helpers

const median = (a: number[]) => {
  if (!a.length) return 0
  const b = [...a].sort((x, y) => x - y)
  const m = b.length >> 1
  return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2
}

const histDist = (a: number[], b: number[]) => {
  let d = 0
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i])
  return d / 2 // 0 = same colors, 1 = nothing in common
}

/** Point we want centered: for a person, the face/chest area; for anything else, its middle. */
const focusY = (d: Det) => (d.person ? d.y + d.h * 0.33 : d.y + d.h / 2)
const importance = (d: Det) => d.score * Math.sqrt(d.w * d.h) * (d.person ? 1 : 0.7)

/** People first; if there are none in this frame, other things (karts, pets, balls…). */
function candidates(dets: Det[]): Det[] {
  const people = dets.filter((d) => d.person && d.score >= 0.35)
  if (people.length) return people
  return dets.filter((d) => !d.person && d.score >= 0.4)
}

// ---------------------------------------------------------------- framing (Close-up / Medium / Wide)

/** How tight AI frames the subject. */
export type Framing = 'close' | 'medium' | 'wide'
export const FRAMINGS: Framing[] = ['close', 'medium', 'wide']
/** Share of the frame height the subject should fill. */
const FILL: Record<Framing, number> = { close: 0.85, medium: 0.72, wide: 0.5 }

interface Box {
  x: number
  y: number
  w: number
  h: number
}

/**
 * The vehicle, animal or board a person is on (a kid in a truck, a rider on a horse), if any:
 * a non-person thing that the person sits in or stands on. Empty parked cars are never picked.
 */
export function rideOf(p: Det, dets: Det[]): Det | null {
  let best: Det | null = null
  for (const o of dets) {
    if (o.person || o.score < 0.35) continue
    const pcx = p.x + p.w / 2
    // The person is over the thing (inside its width, a little margin) …
    if (pcx < o.x - o.w * 0.1 || pcx > o.x + o.w * 1.1) continue
    // … their lower body overlaps it, and they are not far below it.
    const pBottom = p.y + p.h
    if (pBottom < o.y + o.h * 0.15 || p.y > o.y + o.h * 0.6) continue
    // Similar scale: not a toy far away, not a bus in the background.
    const ratio = (o.w * o.h) / Math.max(1e-6, p.w * p.h)
    if (ratio < 0.4 || ratio > 14) continue
    if (!best || o.w * o.h > best.w * best.h) best = o
  }
  return best
}

/** The part of the picture to frame for one detection: face & shoulders, the person (with their vehicle), or more around them. */
export function targetBox(d: Det, dets: Det[], f: Framing): Box {
  // Close-up: the top half (a person's face and shoulders; a vehicle's cabin, where the driver sits).
  if (f === 'close') return { x: d.x, y: d.y, w: d.w, h: d.h * 0.5 }
  if (!d.person) return { x: d.x, y: d.y, w: d.w, h: d.h }
  const ride = rideOf(d, dets)
  if (!ride) return { x: d.x, y: d.y, w: d.w, h: d.h }
  const x = Math.min(d.x, ride.x)
  const y = Math.min(d.y, ride.y)
  return { x, y, w: Math.max(d.x + d.w, ride.x + ride.w) - x, h: Math.max(d.y + d.h, ride.y + ride.h) - y }
}
const centerOf = (b: Box) => ({ cx: b.x + b.w / 2, cy: b.y + b.h / 2 })

/**
 * Zoom so the subject fills its share of the panel (and fits its width), never below 1 and never
 * so far in that the picture gets soft. boxes: the subject's boxes over time (0..1 of the frame).
 */
export function framingZoom(boxes: Box[], f: Framing, aspect: number, srcW: number, srcH: number, panelPx: number): number {
  if (!boxes.length) return 1
  const base = windowSize({ cx: 0.5, cy: 0.5, zoom: 1 }, aspect, srcW, srcH)
  const h = median(boxes.map((b) => b.h))
  const w = median(boxes.map((b) => b.w))
  const sharp = Math.max(1, (base.h * srcH) / (panelPx * 0.55))
  const byH = (base.h * FILL[f]) / Math.max(0.02, h)
  const byW = (base.w * 0.92) / Math.max(0.02, w)
  // A close-up fills the frame with face and shoulders even if the sides get cut; Medium and Wide keep the whole subject.
  const z = f === 'close' ? byH : Math.min(byH, byW)
  return Math.round(Math.min(2.6, sharp, Math.max(1, z)) * 100) / 100
}

/** The main subject's frame box in every sample (for the Center Crop zoom). */
export function mainBoxes(scan: Scan, f: Framing): Box[] {
  const out: Box[] = []
  for (const s of scan.samples) {
    const c = candidates(s.dets)
    if (!c.length) continue
    const d = c.reduce((a, b) => (importance(b) > importance(a) ? b : a))
    out.push(targetBox(d, s.dets, f))
  }
  return out
}

/** The main subject's frame boxes in some samples. */
function boxesIn(samples: Sample[], f: Framing): Box[] {
  return mainBoxes({ start: 0, end: 0, samples, cuts: [], srcW: 0, srcH: 0 }, f)
}

/** Splits samples into shots (between cuts). */
function shots(scan: Scan): Array<{ start: number; samples: Sample[] }> {
  const cuts = [...scan.cuts].sort((a, b) => a - b)
  const out: Array<{ start: number; samples: Sample[] }> = [{ start: -Infinity, samples: [] }]
  for (const c of cuts) out.push({ start: c, samples: [] })
  for (const s of scan.samples) {
    let i = 0
    while (i + 1 < out.length && out[i + 1].start <= s.t) i++
    out[i].samples.push(s)
  }
  return out
}

function medianFilter(v: number[], r = 2): number[] {
  return v.map((_, i) => median(v.slice(Math.max(0, i - r), i + r + 1)))
}

function gaussSmooth(t: number[], v: number[], sigma: number): number[] {
  return t.map((ti) => {
    let sw = 0
    let s = 0
    for (let j = 0; j < t.length; j++) {
      const dt = t[j] - ti
      if (Math.abs(dt) > sigma * 3) continue
      const w = Math.exp(-(dt * dt) / (2 * sigma * sigma))
      sw += w
      s += w * v[j]
    }
    return s / sw
  })
}

/**
 * Like a calm camera operator: if the subject stays in a small area during a shot, hold the
 * frame still; if they move a lot, pan smoothly after them.
 */
function camera(t: number[], cx: number[], cy: number[], winW: number, winH: number) {
  const mx = medianFilter(cx)
  const my = medianFilter(cy)
  const still = (v: number[], win: number) => Math.max(...v) - Math.min(...v) <= win * 0.5
  const steady = (v: number[], win: number) => (still(v, win) ? v.map(() => (Math.max(...v) + Math.min(...v)) / 2) : gaussSmooth(t, v, 0.7))
  return { cx: steady(mx, winW), cy: steady(my, winH) }
}

/** Window size (0..1 of the frame) for a region at a given output aspect. */
function windowSize(region: Region, aspect: number, sw: number, sh: number) {
  const r: Rect = regionRect({ ...region, cx: 0.5, cy: 0.5 }, aspect, sw, sh)
  return { w: r.w / sw, h: r.h / sh }
}

// ---------------------------------------------------------------- AI Smart Crop

/**
 * One path that keeps the main subject (or a small group that fits together) in frame.
 * Picks the subject per frame with a "don't jump around" rule (Viterbi), then smooths it.
 */
export function buildCropTrack(scan: Scan, region: Region, aspect: number, f: Framing = 'medium', panelPx = 0): { track: Track; coverage: number } {
  const win = windowSize(region, aspect, scan.srcW, scan.srcH)
  // Zoom per shot (wide shots closer, close shots wider), as a factor of the zoom for the whole part.
  const zAll = panelPx ? framingZoom(mainBoxes(scan, f), f, aspect, scan.srcW, scan.srcH, panelPx) : 0
  const zmOf = (samples: Sample[]) => {
    if (!zAll) return undefined
    const b = boxesIn(samples, f)
    return b.length >= 2 ? Math.round((framingZoom(b, f, aspect, scan.srcW, scan.srcH, panelPx) / zAll) * 100) / 100 : undefined
  }
  const segs: TrackSeg[] = []
  let found = 0
  let last = { cx: region.cx, cy: region.cy }

  for (const shot of shots(scan)) {
    type St = { cx: number; cy: number; imp: number }
    const rows: Array<{ t: number; states: St[] }> = []
    for (const s of shot.samples) {
      const c = candidates(s.dets)
      if (!c.length) continue
      const states: St[] = c.map((d) => ({ ...centerOf(targetBox(d, s.dets, f)), imp: importance(d) }))
      // A group of subjects that fits in the frame together.
      const sorted = [...c].sort((a, b) => importance(b) - importance(a))
      const group = [sorted[0]]
      for (const d of sorted.slice(1)) {
        const l = Math.min(...group.map((g) => g.x), d.x)
        const r = Math.max(...group.map((g) => g.x + g.w), d.x + d.w)
        if (r - l <= win.w * 0.92) group.push(d)
      }
      if (group.length > 1) {
        const l = Math.min(...group.map((g) => g.x))
        const r = Math.max(...group.map((g) => g.x + g.w))
        states.push({ cx: (l + r) / 2, cy: median(group.map((g) => centerOf(targetBox(g, s.dets, f)).cy)), imp: group.reduce((a, g) => a + importance(g), 0) })
      }
      rows.push({ t: s.t, states })
    }

    const start = segs.length ? shot.start : -Infinity
    if (!rows.length) {
      // Nobody found in this shot: keep the last good position (or the user's own position).
      segs.push({ start, t: [shot.samples[0]?.t ?? 0], cx: [last.cx], cy: [last.cy] })
      continue
    }
    found += rows.length

    // Viterbi: best chain of choices = important subjects, few big jumps.
    const cost: number[][] = []
    const back: number[][] = []
    rows.forEach((row, i) => {
      const max = Math.max(...row.states.map((s) => s.imp))
      const unary = row.states.map((s) => 1 - s.imp / max)
      if (i === 0) {
        cost.push(unary)
        back.push(row.states.map(() => -1))
        return
      }
      const prev = rows[i - 1].states
      const c: number[] = []
      const b: number[] = []
      row.states.forEach((s, j) => {
        let best = Infinity
        let arg = 0
        prev.forEach((p, k) => {
          const v = cost[i - 1][k] + (2 * Math.abs(s.cx - p.cx)) / win.w + Math.abs(s.cy - p.cy) / win.h
          if (v < best) {
            best = v
            arg = k
          }
        })
        c.push(best + unary[j])
        b.push(arg)
      })
      cost.push(c)
      back.push(b)
    })
    let j = cost[cost.length - 1].indexOf(Math.min(...cost[cost.length - 1]))
    const path: St[] = []
    for (let i = rows.length - 1; i >= 0; i--) {
      path.unshift(rows[i].states[j])
      j = back[i][j]
    }
    const t = rows.map((r) => r.t)
    const cam = camera(
      t,
      path.map((p) => p.cx),
      path.map((p) => p.cy),
      win.w,
      win.h,
    )
    segs.push({ start, t, cx: cam.cx, cy: cam.cy, zm: zmOf(shot.samples) })
    last = { cx: cam.cx[cam.cx.length - 1], cy: cam.cy[cam.cy.length - 1] }
  }
  return { track: { segs }, coverage: scan.samples.length ? found / scan.samples.length : 0 }
}

// ---------------------------------------------------------------- AI Split Screen

export interface Subject {
  track: Track
  region: Region
  /** Share of scanned moments where this person was seen (0..1). */
  seen: number
}

/**
 * Finds the 2 main people and follows each one. Uses clothes colors to keep "who is who"
 * the same across the video, plus position so a person isn't swapped from one moment to the next.
 */
export function buildSplitSubjects(scan: Scan, panelAspects: [number, number], panelHeights: [number, number]): Subject[] {
  const per = scan.samples.map((s) => ({
    t: s.t,
    c: candidates(s.dets)
      .sort((a, b) => importance(b) - importance(a))
      .slice(0, 4),
  }))
  const all = per.flatMap((p) => p.c)
  if (!all.length) return []

  // Two "who is who" color prototypes (k-means with k = 2).
  const top = [...all].sort((a, b) => importance(b) - importance(a))
  const p1 = top[0].hist
  const pool = top.slice(0, Math.max(10, Math.ceil(top.length * 0.6)))
  let p2 = pool.reduce((a, b) => (histDist(b.hist, p1) > histDist(a.hist, p1) ? b : a)).hist
  let protos = [p1, p2]
  for (let it = 0; it < 8; it++) {
    const sums = [new Array(p1.length).fill(0), new Array(p1.length).fill(0)]
    const ws = [0, 0]
    for (const d of all) {
      const k = histDist(d.hist, protos[0]) <= histDist(d.hist, protos[1]) ? 0 : 1
      const w = importance(d)
      d.hist.forEach((v, i) => (sums[k][i] += v * w))
      ws[k] += w
    }
    protos = sums.map((s, k) => (ws[k] ? s.map((v) => v / ws[k]) : protos[k]))
    p2 = protos[1]
  }
  const colorsHelp = histDist(protos[0], protos[1]) > 0.22

  // Assign detections to person A / B moment by moment.
  const cuts = [...scan.cuts].sort((a, b) => a - b)
  const shotOf = (t: number) => cuts.filter((c) => c <= t).length
  const tracks: Array<Array<{ t: number; d: Det }>> = [[], []]
  let prev: Array<{ cx: number; shot: number } | null> = [null, null]
  for (const { t, c } of per) {
    const shot = shotOf(t)
    const missing = c.length >= 2 ? 3 : 0.6
    const opts: Array<[Det | null, Det | null]> = [[null, null]]
    c.forEach((a, i) => {
      opts.push([a, null], [null, a])
      c.forEach((b, j) => {
        if (i !== j) opts.push([a, b])
      })
    })
    let best = opts[0]
    let bestCost = Infinity
    for (const o of opts) {
      let cost = 0
      o.forEach((d, k) => {
        if (!d) {
          cost += missing
          return
        }
        if (colorsHelp) cost += histDist(d.hist, protos[k]) * 1.5
        const p = prev[k]
        const cx = d.x + d.w / 2
        if (p && p.shot === shot) cost += Math.abs(cx - p.cx) * 3
        cost -= importance(d) * 0.5
      })
      // Without color help, A = the one on the left at the start of each shot.
      if (!colorsHelp && o[0] && o[1] && (!prev[0] || prev[0].shot !== shot) && o[0].x > o[1].x) cost += 0.5
      if (cost < bestCost) {
        bestCost = cost
        best = o
      }
    }
    best.forEach((d, k) => {
      if (d) {
        tracks[k].push({ t, d })
        prev[k] = { cx: d.x + d.w / 2, shot }
      }
    })
  }

  const subjects: Subject[] = []
  tracks.forEach((list, k) => {
    if (list.length < Math.max(2, per.length * 0.08)) return
    // Zoom so the person fills about 60% of the panel height, but never blurrier than needed.
    const medH = median(list.map((x) => x.d.h))
    const base = windowSize({ cx: 0.5, cy: 0.5, zoom: 1 }, panelAspects[k], scan.srcW, scan.srcH)
    const maxZoomForSharpness = Math.max(1, (base.h * scan.srcH) / (panelHeights[k] * 0.55))
    const zoom = Math.min(2.6, maxZoomForSharpness, Math.max(1, base.h / (medH / 0.6)))
    const region: Region = { cx: median(list.map((x) => x.d.x + x.d.w / 2)), cy: median(list.map((x) => focusY(x.d))), zoom }
    const win = windowSize(region, panelAspects[k], scan.srcW, scan.srcH)

    const segs: TrackSeg[] = []
    let last = { cx: region.cx, cy: region.cy }
    const other = tracks[1 - k]
    for (const shot of shots(scan)) {
      const inShot = list.filter((x) => shot.samples.some((s) => s.t === x.t))
      const start = segs.length ? shot.start : -Infinity
      if (!inShot.length) {
        // This person isn't in this shot. Don't sit on top of the other person:
        // move to the side of the frame away from them.
        const otherIn = other.filter((x) => shot.samples.some((s) => s.t === x.t))
        let cx = last.cx
        if (otherIn.length) {
          const ocx = median(otherIn.map((x) => x.d.x + x.d.w / 2))
          if (Math.abs(cx - ocx) < win.w * 0.6) cx = ocx > 0.5 ? Math.max(win.w / 2, ocx - win.w) : Math.min(1 - win.w / 2, ocx + win.w)
        }
        segs.push({ start, t: [shot.samples[0]?.t ?? 0], cx: [cx], cy: [last.cy] })
        continue
      }
      const t = inShot.map((x) => x.t)
      const cam = camera(
        t,
        inShot.map((x) => x.d.x + x.d.w / 2),
        inShot.map((x) => focusY(x.d)),
        win.w,
        win.h,
      )
      segs.push({ start, t, cx: cam.cx, cy: cam.cy })
      last = { cx: cam.cx[cam.cx.length - 1], cy: cam.cy[cam.cy.length - 1] }
    }
    subjects.push({ track: { segs }, region, seen: list.length / Math.max(1, per.length) })
  })
  // Person on the left goes on top.
  subjects.sort((a, b) => a.region.cx - b.region.cx)
  return subjects
}

// ---------------------------------------------------------------- export (ffmpeg)

/** Straight-line piece of a path: value goes from v0 at t0 to v1 at t1 (part-relative seconds). */
export interface Piece {
  t0: number
  t1: number
  v0: number
  v1: number
}
export interface PanelPath {
  x: Piece[]
  y: Piece[]
}

/** Drops points that a straight line already explains (within `tol` pixels). */
function simplify(pts: Array<[number, number]>, tol: number): Array<[number, number]> {
  if (pts.length <= 2) return pts
  const [a, b] = [pts[0], pts[pts.length - 1]]
  let far = -1
  let farD = tol
  for (let i = 1; i < pts.length - 1; i++) {
    const f = (pts[i][0] - a[0]) / (b[0] - a[0] || 1)
    const d = Math.abs(pts[i][1] - (a[1] + (b[1] - a[1]) * f))
    if (d > farD) {
      farD = d
      far = i
    }
  }
  if (far < 0) return [a, b]
  return [...simplify(pts.slice(0, far + 1), tol).slice(0, -1), ...simplify(pts.slice(far), tol)]
}

/**
 * The crop window's top-left corner (source pixels) over one part, as straight-line pieces
 * that ffmpeg can follow frame by frame. Matches what the preview shows.
 */
export function panelPath(track: Track, region: Region, aspect: number, sw: number, sh: number, partStart: number, partEnd: number, from = partStart, to = partEnd): PanelPath {
  const at = (t: number) => {
    const p = sampleTrack(track, t)
    return regionRect({ ...region, cx: p.cx, cy: p.cy }, aspect, sw, sh)
  }
  const out: PanelPath = { x: [], y: [] }
  const bounds = track.segs.map((s) => s.start)
  for (let i = 0; i < track.segs.length; i++) {
    // Only from..to (one piece of the part); times stay relative to the part start.
    const a = Math.max(from, bounds[i])
    const b = Math.min(to, i + 1 < bounds.length ? bounds[i + 1] : Infinity)
    if (b <= a) continue
    // Sample just inside this shot so a cut is a clean jump.
    const ts = [a, ...track.segs[i].t.filter((t) => t > a && t < b), b - 1e-3].filter((t, j, arr) => j === 0 || t > arr[j - 1])
    const rects = ts.map((t) => at(Math.max(a, t)))
    for (const axis of ['x', 'y'] as const) {
      const pts = simplify(
        ts.map((t, j) => [t - partStart, rects[j][axis]] as [number, number]),
        1,
      )
      for (let j = 0; j < pts.length - 1; j++) out[axis].push({ t0: pts[j][0], t1: pts[j + 1][0], v0: pts[j][1], v1: pts[j + 1][1] })
      const lastP = pts[pts.length - 1]
      const end = b === to ? Infinity : b - partStart
      if (pts.length === 1 || end > lastP[0]) out[axis].push({ t0: lastP[0], t1: end, v0: lastP[1], v1: lastP[1] })
    }
  }
  return out
}

/** Short number text for ffmpeg: only drops zeros after the decimal point (1500 stays 1500, 2.50 → 2.5). */
export const num = (v: number, d = 3) => {
  let s = v.toFixed(d)
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '')
  return s === '-0' ? '0' : s
}

/** ffmpeg expression of `t` for a list of pieces, as a balanced if-tree (shallow, fast). */
export function piecesExpr(pieces: Piece[]): string {
  if (!pieces.length) return '0'
  const one = (p: Piece) => {
    if (!isFinite(p.t1) || Math.abs(p.v1 - p.v0) < 0.5 || p.t1 - p.t0 < 1e-4) return num(Math.round(p.v0), 0)
    const slope = (p.v1 - p.v0) / (p.t1 - p.t0)
    return `(${num(p.v0 - slope * p.t0, 2)}+(${num(slope, 3)})*t)`
  }
  const tree = (lo: number, hi: number): string => {
    if (lo === hi) return one(pieces[lo])
    const mid = (lo + hi + 1) >> 1
    return `if(lt(t,${num(pieces[mid].t0)}),${tree(lo, mid - 1)},${tree(mid, hi)})`
  }
  return tree(0, pieces.length - 1)
}

// ---------------------------------------------------------------- hand-framed sections

/** A part of the video the user framed by hand: from..to (video seconds) at a fixed position. */
export interface ManualSpan {
  id: string
  from: number
  to: number
  cx: number
  cy: number
}
export type Manual = Partial<Record<RegionKey, ManualSpan[]>>

/** Seconds used to glide between the AI path and a hand-framed section (no jump). */
const BLEND = 0.3

/** The span of `list` that covers time t, if any. */
export const spanAt = (list: ManualSpan[] | undefined, t: number) => list?.find((s) => t >= s.from - 1e-3 && t < s.to)

/**
 * Puts the user's hand-framed sections into an AI path. Inside a section the frame stays where the
 * user put it; around it the frame glides from/to the AI path over BLEND seconds. A shot change is
 * still a clean cut. The result is a normal Track, so the preview and the export follow it alike.
 */
function withSpans(track: Track, spans: ManualSpan[]): Track {
  if (!spans.length) return track
  const segs = track.segs.map((sg, i) => {
    const s0 = i === 0 ? -Infinity : sg.start
    const s1 = i + 1 < track.segs.length ? track.segs[i + 1].start : Infinity
    const mine = spans
      .filter((sp) => sp.to > s0 && sp.from < s1)
      .map((sp) => ({ a: Math.max(sp.from, s0), b: Math.min(sp.to, s1), cx: sp.cx, cy: sp.cy }))
      .sort((x, y) => x.a - y.a)
    if (!mine.length) return sg
    const ai = (t: number) => lerpSeg(sg, t)
    const aiPts = sg.t.map((t, j) => ({ t, cx: sg.cx[j], cy: sg.cy[j] }))
    const pts: Array<{ t: number; cx: number; cy: number }> = []
    let after = s0 // AI points later than this may be used
    mine.forEach((m, k) => {
      const gapPrev = k > 0 ? m.a - mine[k - 1].b : m.a - s0
      const gapNext = k + 1 < mine.length ? mine[k + 1].a - m.b : s1 - m.b
      // Two sections close together: glide straight from one to the other (no AI in between).
      const bIn = gapPrev >= 2 * BLEND ? BLEND : k === 0 ? Math.min(BLEND, gapPrev) : 0
      const bOut = gapNext >= 2 * BLEND ? BLEND : k + 1 === mine.length ? Math.min(BLEND, gapNext) : 0
      const inT = m.a - bIn
      for (const p of aiPts) if (p.t > after && p.t < inT) pts.push(p)
      if (bIn > 1e-3) pts.push({ t: inT, ...ai(inT) })
      pts.push({ t: m.a, cx: m.cx, cy: m.cy })
      if (m.b > m.a && isFinite(m.b)) pts.push({ t: m.b, cx: m.cx, cy: m.cy })
      if (bOut > 1e-3 && isFinite(m.b)) {
        pts.push({ t: m.b + bOut, ...ai(m.b + bOut) })
        after = m.b + bOut
      } else after = m.b
    })
    for (const p of aiPts) if (p.t > after) pts.push(p)
    pts.sort((x, y) => x.t - y.t)
    return { start: sg.start, t: pts.map((p) => p.t), cx: pts.map((p) => p.cx), cy: pts.map((p) => p.cy), zm: sg.zm }
  })
  return { segs }
}

/** The AI paths with the user's hand-framed sections applied. */
export function withManual(motion: AiMotion, manual: Manual): AiMotion {
  const out: AiMotion = {}
  for (const key of Object.keys(motion) as RegionKey[]) {
    const tr = motion[key]!
    const spans = manual[key]
    out[key] = spans?.length ? withSpans(tr, spans) : tr
  }
  return out
}

// ---------------------------------------------------------------- still paths, one-section AI

/**
 * A path that does not move: in every layout section it holds that section's own framing.
 * Used when the user frames moments by hand without AI: the rest of the video keeps the
 * default position, and withManual() puts the hand-framed moments on top.
 */
export function staticTrack(s: Settings, key: RegionKey): Track {
  const n = hasLayoutChanges(s) ? s.layoutSegs.length : 1
  const segs: TrackSeg[] = []
  for (let i = 0; i < n; i++) {
    const r = sectionSettings(s, i)[key]
    const start = i === 0 ? 0 : s.layoutCuts[i - 1]
    segs.push({ start, t: [start], cx: [r.cx], cy: [r.cy] })
  }
  return { segs }
}

/** `ai` between from and to, `rest` everywhere else (clean cuts at both ends). */
export function clipTrack(ai: Track, rest: Track, from: number, to: number): Track {
  const at = (tr: Track, t: number) => segAt(tr, t)
  const out: TrackSeg[] = []
  for (const sg of rest.segs) if (sg.start < from) out.push(sg)
  out.push({ ...at(ai, from), start: from })
  for (const sg of ai.segs) if (sg.start > from && sg.start < to) out.push(sg)
  out.push({ ...at(rest, to), start: to })
  for (const sg of rest.segs) if (sg.start > to) out.push(sg)
  return { segs: out }
}

/** Only the part of a scan between from and to. */
export function subScan(scan: Scan, from: number, to: number): Scan {
  return {
    ...scan,
    start: Math.max(scan.start, from),
    end: Math.min(scan.end, to),
    samples: scan.samples.filter((x) => x.t >= from - 1e-3 && x.t <= to + 1e-3),
    cuts: scan.cuts.filter((c) => c > from && c < to),
  }
}

/** Two scans of different parts of the same video as one (newer samples win where they overlap). */
export function mergeScans(old: Scan | null, add: Scan): Scan {
  if (!old) return add
  const keep = old.samples.filter((x) => x.t < add.start - 1e-3 || x.t > add.end + 1e-3)
  const cuts = [...old.cuts.filter((c) => c < add.start || c > add.end), ...add.cuts].sort((a, b) => a - b)
  return {
    ...add,
    start: Math.min(old.start, add.start),
    end: Math.max(old.end, add.end),
    samples: [...keep, ...add.samples].sort((a, b) => a.t - b.t),
    cuts,
  }
}

/** Time ranges, joined where they touch or overlap. */
export function joinRanges(list: Array<[number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = []
  for (const [a, b] of [...list].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1]
    if (last && a <= last[1] + 0.5) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}
/** True when [from, to] lies inside one of the ranges (0.5 s slack at the ends). */
export const covers = (list: Array<[number, number]>, from: number, to: number) => list.some(([a, b]) => a <= from + 0.5 && b >= to - 0.5)
