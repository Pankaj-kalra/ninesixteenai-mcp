/** Turns the options of a tool call into the website's Settings, the parts to make, and the AI camera paths. */
import { baseStyle, defaultLogo, freshSettings, newPartLabel, newSticker, newTextLayer, outputSize, STYLE_PRESETS } from '../engine/defaults'
import { buildPlan } from '../engine/layout'
import { computeParts } from '../engine/segments'
import { directLayout } from '../engine/ai/director'
import { buildCropTrack, buildSplitSubjects, clipTrack, joinRanges, staticTrack, subScan, type AiMotion, type Scan, type Subject, type Track } from '../engine/ai/track'
import { FRAME_KEYS, type LayoutMode, type Part, type Region, type SectionFrame, type Settings, type TextStyle } from '../engine/types'

export interface Section {
  start: number
  end: number
  layout: LayoutMode
  why?: string
  follow: boolean
  frame: SectionFrame
}
/* eslint-disable @typescript-eslint/no-explicit-any */
type Opts = Record<string, any>

const defined = (o: Opts) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null))
const region = (o: Opts | undefined, d: Region): Region => (o ? { cx: o.x ?? d.cx, cy: o.y ?? d.cy, zoom: o.zoom ?? d.zoom } : d)

function styleOf(o: Opts, base: TextStyle): TextStyle {
  const preset = STYLE_PRESETS.find((p) => p.name === o.style)
  const st: TextStyle = preset ? { ...baseStyle, ...preset.style, ...(base === baseStyle ? {} : { size: base.size }) } : { ...base }
  Object.assign(st, defined({ font: o.font, weight: o.weight, italic: o.italic, size: o.size, color: o.color, uppercase: o.uppercase, align: o.align, maxWidth: o.max_width }))
  if (o.outline_color) Object.assign(st, { outline: true, outlineColor: o.outline_color })
  if (o.box_color) Object.assign(st, { box: true, boxColor: o.box_color })
  if (o.box_opacity != null) st.boxOpacity = o.box_opacity
  if (o.shadow != null) st.shadow = o.shadow
  return st
}

export function toSettings(o: Opts, logoUrl: string | null): Settings {
  const s = freshSettings()
  Object.assign(
    s,
    defined({
      aspect: o.aspect, resolution: o.resolution, quality: o.quality, aiFraming: o.framing,
      blurStrength: o.blur_strength, bgDim: o.background_dim, bgColor: o.background_color,
      fitPosition: o.fit_position, fitZoom: o.fit_zoom,
      splitRatio: o.split?.ratio, splitDivider: o.split?.divider, splitDividerColor: o.split?.divider_color, splitDividerWidth: o.split?.divider_width,
      trimStart: o.trim_start, trimEnd: o.trim_end,
      mute: o.sound?.mute, volume: o.sound?.volume, videoFade: o.video_fade, audioFade: o.sound?.fade, fadeSeconds: o.fade_seconds,
      musicMode: o.music && (o.music.replace_original ? 'replace' : 'mix'), musicVolume: o.music?.volume, musicStart: o.music?.start,
      musicLoop: o.music?.loop, musicAcross: o.music && (o.music.continue_across_shorts ? 'continue' : 'same'),
      duck: o.music?.lower_when_talking, duckStrength: o.music?.lower_strength, voiceVolume: o.voiceover?.volume,
    }),
  )
  s.crop = region(o.crop, s.crop)
  s.splitTop = region(o.split?.top, s.splitTop)
  s.splitBottom = region(o.split?.bottom, s.splitBottom)
  if (o.layout && o.layout !== 'auto') s.layout = o.layout

  if (o.clips?.length) {
    s.splitMode = 'ranges'
  } else if (o.parts) {
    s.splitMode = 'parts'
    s.partsCount = o.parts
  } else if (o.part_seconds) {
    s.splitMode = 'fixed'
    s.partSeconds = o.part_seconds
    if (o.last_part) s.lastPartRule = o.last_part
  } else s.splitMode = 'none'

  for (const t of o.titles ?? []) {
    const l = newTextLayer(t.y ?? 0.12)
    l.x = t.x ?? 0.5
    l.text = t.text ?? ''
    if (t.text_per_short?.length) {
      l.perPart = true
      l.partTexts = t.text_per_short
      l.text ||= t.text_per_short[0]
    }
    l.style = styleOf(t, l.style)
    s.layers.push(l)
  }
  if (o.part_label) {
    const l = newPartLabel()
    l.text = o.part_label.text ?? l.text
    l.x = o.part_label.x ?? l.x
    l.y = o.part_label.y ?? l.y
    l.style = styleOf(o.part_label, l.style)
    s.layers.push(l)
  }
  ;(o.stickers ?? []).forEach((k: Opts, i: number) => {
    s.stickers.push({ ...newSticker(k.emoji, i), ...defined({ x: k.x, y: k.y, size: k.size, rotation: k.rotation, opacity: k.opacity, from: k.from, to: k.to, part: k.short }) })
  })
  if (logoUrl) {
    s.logo = { ...defaultLogo, dataUrl: logoUrl, ...defined({ x: o.logo.x, y: o.logo.y, size: o.logo.size, opacity: o.logo.opacity, shape: o.logo.shape, border: o.logo.border, shadow: o.logo.shadow }) }
  }
  return s
}

const r2 = (v: number) => Math.round(v * 100) / 100

export function partsOf(s: Settings, o: Opts, duration: number): Part[] {
  if (o.clips?.length) {
    return o.clips.map((c: { start: number; end: number }, i: number) => {
      const end = Math.min(c.end, duration)
      if (end - c.start < 0.5) throw new Error(`Clip ${i + 1} (${c.start}–${c.end} s) is shorter than 0.5 seconds or outside the video, which is ${r2(duration)} s long.`)
      return { index: i + 1, start: r2(c.start), end: r2(end) }
    })
  }
  const { parts, errors } = computeParts(s, duration)
  if (errors.length || !parts.length) throw new Error(errors[0] ?? 'Nothing to make: the chosen part of the video is too short.')
  return parts
}

/** Time ranges the AI has to look at: only what ends up in a Short. */
export const rangesOf = (parts: Part[]) => joinRanges(parts.map((p) => [p.start, p.end] as [number, number]))

export const needsAi = (o: Opts) =>
  o.layout === 'auto' || (o.ai_follow !== false && (o.sections?.length ? o.sections.some((x: Opts) => x.layout === 'crop' || x.layout === 'split') : o.layout === 'crop' || o.layout === 'split'))

/** Same as the AI Split Screen button on the website: the 2 main people, one per half. */
const SPLIT_MAX_ZOOM = 1.8
function splitOf(scan: Scan, s: Settings, sw: number, sh: number, W: number, H: number) {
  const panels = buildPlan({ ...s, layout: 'split' }, sw, sh, W, H).panels
  if (panels.length < 2) return null
  const [pt, pb] = panels
  const subjects = buildSplitSubjects(scan, [pt.dst.w / pt.dst.h, pb.dst.w / pb.dst.h], [pt.dst.h, pb.dst.h])
  if (!subjects.length) return null
  const zoom = Math.max(1, Math.min(SPLIT_MAX_ZOOM, ...subjects.map((x) => x.region.zoom)))
  const [a, b] = subjects.map((x) => ({ ...x, region: { ...x.region, zoom } }))
  const bottom: Subject = b ?? { ...a, region: { cx: a.region.cx, cy: 0.5, zoom: 1 } }
  return { top: a, bottom }
}

/** Decides the layout sections and the paths the AI follows. Changes `s` (layout, cuts, frames). */
export function applyLayout(s: Settings, o: Opts, scan: Scan | null, ranges: Array<[number, number]>, duration: number, sw: number, sh: number): { motion: AiMotion | null; sections: Section[]; notes: string[] } {
  const { W, H } = outputSize(s.aspect, s.resolution)
  const notes: string[] = []
  const base = Object.fromEntries(FRAME_KEYS.map((k) => [k, s[k]])) as SectionFrame
  const followAll = o.ai_follow !== false && !!scan
  let list: Section[] = []

  if (o.layout === 'auto' && scan) {
    for (const [a, b] of ranges) {
      const d = directLayout(subScan(scan, a, b), a, b)
      for (const x of d.sections) list.push({ start: x.start, end: x.end, layout: x.layout, why: x.why, follow: true, frame: { ...base, crop: { ...s.crop, cx: 0.5, cy: 0.5 } } })
    }
  } else if (o.sections?.length) {
    const given = [...o.sections].sort((a: Opts, b: Opts) => a.start - b.start)
    given.forEach((x: Opts, i: number) => {
      const next = given[i + 1]
      const frame: SectionFrame = { ...base }
      if (x.crop) frame.crop = region(x.crop, s.crop)
      if (x.framing) frame.aiFraming = x.framing
      if (x.split_top) frame.splitTop = region(x.split_top, s.splitTop)
      if (x.split_bottom) frame.splitBottom = region(x.split_bottom, s.splitBottom)
      // A position set by hand wins over the AI in that section.
      list.push({ start: i === 0 ? 0 : x.start, end: next ? next.start : duration, layout: x.layout, follow: followAll && x.ai_follow !== false && !x.crop && !x.split_top && !x.split_bottom, frame })
    })
  } else list = [{ start: 0, end: duration, layout: s.layout, follow: followAll, frame: base }]

  // Split Screen: find the two people of every section.
  const tops: Array<{ a: number; b: number; top: Subject; bottom: Subject }> = []
  for (const x of list) {
    if (x.layout !== 'split' || !x.follow || !scan) continue
    const r = splitOf(subScan(scan, Math.max(x.start, ranges[0][0]), Math.min(x.end, ranges[ranges.length - 1][1])), { ...s, ...x.frame }, sw, sh, W, H)
    if (r) {
      x.frame = { ...x.frame, splitTop: r.top.region, splitBottom: r.bottom.region }
      tops.push({ a: x.start, b: x.end, ...r })
    } else if (o.layout === 'auto') Object.assign(x, { layout: 'blur', why: 'no clear subject' })
    else {
      x.follow = false
      notes.push(`The AI found nobody to follow between ${r2(x.start)} and ${r2(x.end)} s, so Split Screen uses its fixed boxes there.`)
    }
  }
  // Neighbours with the same layout are one section (each Split Screen section keeps its own two people).
  const merged: Section[] = []
  for (const x of list) {
    const last = merged[merged.length - 1]
    if (o.layout === 'auto' && last && last.layout === x.layout && x.layout !== 'split') last.end = x.end
    else merged.push({ ...x })
  }

  const motion: AiMotion = {}
  const cropSecs = merged.filter((x) => x.layout === 'crop')
  if (scan && cropSecs.some((x) => x.follow)) {
    const built = new Map<string, ReturnType<typeof buildCropTrack>>()
    const get = (f: 'close' | 'medium' | 'wide') => {
      if (!built.has(f)) built.set(f, buildCropTrack(scan, s.crop, W / H, f))
      return built.get(f)!
    }
    let tr: Track = get(cropSecs.find((x) => x.follow)!.frame.aiFraming ?? 'medium').track
    if (cropSecs.length > 1)
      for (const x of cropSecs) tr = clipTrack(x.follow ? get(x.frame.aiFraming ?? 'medium').track : staticTrack({ ...s, ...x.frame }, 'crop'), tr, x.start, x.end)
    motion.crop = tr
    if ([...built.values()][0].coverage < 0.05) notes.push('The AI found almost no people or main subject to follow, so the crop stays in the middle there. Blur layout may look better.')
  }
  if (tops.length) {
    for (const [key, pick] of [['splitTop', 'top'], ['splitBottom', 'bottom']] as const) {
      let tr = tops[0][pick].track
      for (const x of tops) tr = clipTrack(x[pick].track, tr, x.a, x.b)
      for (const x of merged) if (x.layout === 'split' && !x.follow) tr = clipTrack(staticTrack({ ...s, ...x.frame }, key), tr, x.start, x.end)
      motion[key] = tr
    }
  }

  const many = merged.length > 1
  Object.assign(s, merged[0].frame, {
    layout: merged[0].layout,
    layoutCuts: many ? merged.slice(1).map((x) => x.start) : [],
    layoutSegs: many ? merged.map((x) => x.layout) : [],
    layoutFrames: many ? merged.map((x) => x.frame) : [],
  })
  return { motion: Object.keys(motion).length ? motion : null, sections: merged, notes }
}
