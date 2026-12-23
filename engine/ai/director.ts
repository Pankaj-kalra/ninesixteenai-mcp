/**
 * AI Auto Layout: looks at what the AI scan found in every shot and picks a layout for it,
 * like a director choosing camera angles:
 *
 *   one main person or thing        → Center Crop (AI follows it)
 *   two people close together       → Center Crop (one frame holds both)
 *   two people far apart            → Split Screen (one person per half)
 *   nobody, tiny people, a crowd    → Blur Fill (keeps the whole picture)
 *
 * Then it smooths the result so the layout never flickers: very short shots join a neighbour,
 * and neighbours with the same layout become one section. Pure math on the scan, so it is
 * instant and easy to test.
 */
import type { LayoutMode } from '../types'
import type { Det, Scan } from './track'

export type ShotKind = 'one' | 'together' | 'apart' | 'group' | 'none'

export interface DirectorOptions {
  /** Width of the 9:16 window as a share of the source width (16:9 source → 0.316). */
  cropShare: number
  /** A "shot" shorter than this (seconds) is almost always a false cut (flash, fast motion): it joins a neighbour. */
  minSection: number
  /** Lowest detector score that counts. */
  minScore: number
  /** Subjects smaller than this (height, 0..1) are treated as background. */
  minHeight: number
}

export interface DirectorSection {
  start: number
  end: number
  layout: LayoutMode
  kind: ShotKind
  /** Plain-language reason, shown next to the section. */
  why: string
}

export interface DirectorResult {
  sections: DirectorSection[]
  /** Cut times (seconds) between sections, for layoutCuts. */
  cuts: number[]
  /** One layout per section, for layoutSegs. */
  segs: LayoutMode[]
  /** Share of the scanned time where at least one subject was found. */
  coverage: number
}

export const defaultDirectorOptions = (srcW: number, srcH: number): DirectorOptions => ({
  cropShare: Math.min(1, (9 / 16) / (srcW / srcH)),
  minSection: 1,
  minScore: 0.4,
  minHeight: 0.12,
})

const LAYOUT_OF: Record<ShotKind, LayoutMode> = { one: 'crop', together: 'crop', apart: 'split', group: 'blur', none: 'blur' }
const WHY: Record<ShotKind, string> = {
  one: 'one main subject',
  together: 'people close together',
  apart: '2 people far apart',
  group: 'a group across the frame',
  none: 'no clear subject',
}

/** Things people ride or sit in: they count as a subject (with the person in them). */
const RIDES = new Set(['car', 'truck', 'bus', 'motorcycle', 'bicycle', 'boat', 'horse'])

/** Is person p sitting in / standing on ride r? */
const onRide = (p: Det, r: Det) => {
  const cx = p.x + p.w / 2
  return cx > r.x - r.w * 0.1 && cx < r.x + r.w * 1.1 && p.y + p.h > r.y + r.h * 0.1 && p.y < r.y + r.h * 0.6
}

/**
 * The subjects that matter in one sample. A vehicle (truck, car, kart, bike, horse…) counts as a
 * subject together with whoever is in it, so two kids in two trucks are 2 subjects even when the
 * detector misses the kids. Other people count on their own. Other things (pets, balls…) only when
 * there are no people or vehicles.
 */
export function subjectsOf(dets: Det[], o: DirectorOptions): Det[] {
  const ok = dets.filter((d) => d.score >= o.minScore && d.h >= o.minHeight)
  // Vehicles are big and steady but the detector gives them lower scores than people (0.35–0.5 is
  // normal for a truck it clearly sees), so they count from 0.3.
  const rides = dets.filter((d) => !d.person && d.kind && RIDES.has(d.kind) && d.score >= Math.min(o.minScore, 0.3) && d.h >= o.minHeight)
  const people = ok.filter((d) => d.person)
  let list: Det[]
  if (rides.length) {
    const riders = rides.map((r) => {
      // The vehicle with its riders, as one box.
      const on = people.filter((p) => onRide(p, r))
      const x = Math.min(r.x, ...on.map((p) => p.x))
      const y = Math.min(r.y, ...on.map((p) => p.y))
      const x2 = Math.max(r.x + r.w, ...on.map((p) => p.x + p.w))
      const y2 = Math.max(r.y + r.h, ...on.map((p) => p.y + p.h))
      return { ...r, x, y, w: x2 - x, h: y2 - y, person: true }
    })
    list = [...people.filter((p) => !rides.some((r) => onRide(p, r))), ...riders]
  } else list = people.length ? people : ok
  return [...list].sort((a, b) => b.w * b.h - a.w * a.h)
}

/** What kind of picture one sample is. */
export function classifySample(dets: Det[], o: DirectorOptions): ShotKind {
  const subs = subjectsOf(dets, o)
  if (!subs.length) return 'none'
  if (subs.length === 1) return 'one'
  const [a, b] = subs
  // A much smaller second subject is background (someone far behind): frame the main one.
  if (b.w * b.h < a.w * a.h * 0.25) return 'one'
  const left = Math.min(a.x, b.x)
  const right = Math.max(a.x + a.w, b.x + b.w)
  if (right - left <= o.cropShare * 0.95) return 'together'
  // Three or more similar-size subjects spread across the frame: keep everyone.
  const third = subs[2]
  if (third && third.w * third.h >= b.w * b.h * 0.5) {
    const l3 = Math.min(left, third.x)
    const r3 = Math.max(right, third.x + third.w)
    if (r3 - l3 > o.cropShare) return 'group'
  }
  return 'apart'
}

/**
 * The kind that best describes a stretch of samples (majority vote; "apart" wins ties because it keeps both people).
 * keepPeople: a stretch where people are visible 40%+ of the time is not called "no subject" (off for the
 * frame-by-frame smoothing, so a change is found right where it happens).
 */
export function voteShot(kinds: ShotKind[], keepPeople = true): ShotKind {
  if (!kinds.length) return 'none'
  const n: Record<ShotKind, number> = { one: 0, together: 0, apart: 0, group: 0, none: 0 }
  for (const k of kinds) n[k]++
  // Group the kinds by the layout they lead to, then pick the most common kind inside the winning layout.
  const byLayout: Record<LayoutMode, number> = { crop: n.one + n.together, split: n.apart, blur: n.group + n.none, fit: 0, color: 0 }
  const order: LayoutMode[] = ['split', 'crop', 'blur']
  let best: LayoutMode = 'blur'
  for (const l of order) if (byLayout[l] > byLayout[best]) best = l
  // "No clear subject" only for a really empty shot: if people show up in at least 1 of 5 moments, frame them.
  if (keepPeople && best === 'blur' && n.none > n.group && byLayout.crop + byLayout.split >= kinds.length * 0.2) best = byLayout.split >= byLayout.crop ? 'split' : 'crop'
  const cands = (Object.keys(n) as ShotKind[]).filter((k) => LAYOUT_OF[k] === best)
  return cands.sort((a, b) => n[b] - n[a])[0]
}

/** Picks a layout for every shot between `from` and `to`. */
export function directLayout(scan: Scan, from: number, to: number, opts?: Partial<DirectorOptions>): DirectorResult {
  const o = { ...defaultDirectorOptions(scan.srcW, scan.srcH), ...opts }
  const a0 = Math.max(from, scan.start)
  const b0 = Math.min(to, scan.end)
  const edges = [a0, ...scan.cuts.filter((c) => c > a0 + 1e-3 && c < b0 - 1e-3).sort((x, y) => x - y), b0]
  let found = 0
  let total = 0
  let shots: DirectorSection[] = []
  for (let i = 0; i < edges.length - 1; i++) {
    const s = edges[i]
    const e = edges[i + 1]
    const inShot = scan.samples.filter((x) => x.t >= s && x.t < e)
    const kinds = inShot.map((x) => classifySample(x.dets, o))
    total += kinds.length
    found += kinds.filter((k) => k !== 'none').length
    // One layout per shot, decided from all of the shot's moments: the layout only changes where the video cuts.
    const kind = voteShot(kinds)
    shots.push({ start: s, end: e, kind, layout: LAYOUT_OF[kind], why: WHY[kind] })
  }
  shots = smooth(shots, o.minSection)
  const sections = shots.map((x) => ({ ...x, start: round2(x.start), end: round2(x.end) }))
  return {
    sections,
    cuts: sections.slice(1).map((x) => x.start),
    segs: sections.map((x) => x.layout),
    coverage: total ? found / total : 0,
  }
}

const round2 = (v: number) => Math.round(v * 100) / 100

/** Joins neighbours with the same layout, then folds sections shorter than `min` into a neighbour. */
export function smooth(list: DirectorSection[], min: number): DirectorSection[] {
  let out = mergeSame(list)
  // Fold the shortest too-short section into its longer neighbour, again and again, until none is left.
  for (let guard = 0; guard < 1000; guard++) {
    if (out.length < 2) break
    let k = -1
    for (let i = 0; i < out.length; i++) {
      const d = out[i].end - out[i].start
      if (d < min && (k < 0 || d < out[k].end - out[k].start)) k = i
    }
    if (k < 0) break
    const prev = out[k - 1]
    const next = out[k + 1]
    const into = !prev ? next : !next ? prev : prev.end - prev.start >= next.end - next.start ? prev : next
    if (into === prev) prev.end = out[k].end
    else next.start = out[k].start
    out.splice(k, 1)
    out = mergeSame(out)
  }
  return out
}

function mergeSame(list: DirectorSection[]): DirectorSection[] {
  const out: DirectorSection[] = []
  for (const x of list) {
    const last = out[out.length - 1]
    if (last && last.layout === x.layout) {
      // Keep the reason of the longer part.
      if (x.end - x.start > last.end - last.start) {
        last.kind = x.kind
        last.why = x.why
      }
      last.end = x.end
    } else out.push({ ...x })
  }
  return out
}
