import { piecesExpr, type Piece } from './ai/track'
import { blurRadius, type LayoutPlan } from './layout'
import type { Part, Settings } from './types'

const QUALITY = {
  high: { preset: 'veryfast', crf: 20 },
  balanced: { preset: 'superfast', crf: 23 },
  fast: { preset: 'ultrafast', crf: 26 },
} as const

const hex = (c: string) => '0x' + c.replace('#', '').slice(0, 6)

/**
 * Chains that turn one video input into the finished picture for one layout (W×H, before text/logo).
 * Labels are prefixed with `tag` so several layouts can live in one graph.
 */
function layoutChains(plan: LayoutPlan, s: Settings, input0: string, out: string, tag: string, chains: string[], drawDivider: boolean) {
  const { W, H } = plan
  const L = (n: string) => `[${tag}${n}]`

  // Big sources (e.g. 4K): shrink once at the start so every later step works on fewer pixels.
  const need = Math.max(...plan.panels.map((p) => p.dst.w / p.src.w))
  const f = Math.min(1, need * 1.02)
  let src0 = input0
  let panels = plan.panels
  if (f < 0.85) {
    const pw = Math.max(2, Math.floor((plan.srcW * f) / 2) * 2)
    const ph = Math.max(2, Math.floor((plan.srcH * f) / 2) * 2)
    const fx = pw / plan.srcW
    const fy = ph / plan.srcH
    chains.push(`${input0}scale=${pw}:${ph}${L('pre')}`)
    src0 = L('pre')
    panels = plan.panels.map((p) => {
      const w = Math.min(pw, Math.max(2, Math.floor((p.src.w * fx) / 2) * 2))
      const h = Math.min(ph, Math.max(2, Math.floor((p.src.h * fy) / 2) * 2))
      const x = Math.min(pw - w, Math.max(0, Math.round(p.src.x * fx)))
      const y = Math.min(ph - h, Math.max(0, Math.round(p.src.y * fy)))
      const fit = (list: Piece[], f: number, max: number) =>
        list.map((q) => ({ ...q, v0: Math.min(max, Math.max(0, q.v0 * f)), v1: Math.min(max, Math.max(0, q.v1 * f)) }))
      const path = p.path && { x: fit(p.path.x, fx, pw - w), y: fit(p.path.y, fy, ph - h) }
      return { ...p, src: { x, y, w, h }, path }
    })
  }
  const needBg = plan.background === 'blur'
  const streams = panels.length + (needBg ? 1 : 0)
  const labels = Array.from({ length: streams }, (_, i) => L(`s${i}`))

  if (streams > 1) chains.push(`${src0}split=${streams}${labels.join('')}`)
  const input = (i: number) => (streams > 1 ? labels[i] : src0)

  let next = 0
  if (needBg) {
    const bw = Math.max(16, Math.round(W / 16) * 2)
    const bh = Math.max(16, Math.round(H / 16) * 2)
    const r = Math.min(blurRadius(s.blurStrength), Math.floor(Math.min(bw, bh) / 2) - 1)
    chains.push(
      `${input(next++)}scale=${bw}:${bh}:force_original_aspect_ratio=increase,crop=${bw}:${bh},` +
        `boxblur=${r}:2,eq=brightness=${(-s.bgDim).toFixed(2)},scale=${W}:${H},setsar=1${L('bg')}`,
    )
  }

  panels.forEach((p, i) => {
    const cx = p.path ? `'${piecesExpr(p.path.x)}'` : String(p.src.x)
    const cy = p.path ? `'${piecesExpr(p.path.y)}'` : String(p.src.y)
    let chain = `${input(next++)}crop=w=${p.src.w}:h=${p.src.h}:x=${cx}:y=${cy},scale=${p.dst.w}:${p.dst.h},setsar=1`
    if (plan.background === 'color') chain += `,pad=${W}:${H}:${p.dst.x}:${p.dst.y}:color=${hex(plan.bgColor)}`
    chains.push(`${chain}${L(`p${i}`)}`)
  })

  // The split line is normally drawn in the overlay picture; with mixed layouts it is drawn here,
  // so it only shows while Split Screen is on.
  const divider =
    drawDivider && plan.dividerY != null
      ? (() => {
          const t = Math.max(2, Math.round((s.splitDividerWidth * W) / 1080 / 2) * 2)
          return `,drawbox=x=0:y=${Math.max(0, Math.round(plan.dividerY - t / 2))}:w=${W}:h=${t}:color=${hex(s.splitDividerColor)}:t=fill`
        })()
      : ''
  if (needBg) chains.push(`${L('bg')}${L('p0')}overlay=${panels[0].dst.x}:${panels[0].dst.y}${divider}[${out}]`)
  else if (panels.length > 1) chains.push(`${panels.map((_, i) => L(`p${i}`)).join('')}vstack=inputs=${panels.length}${divider}[${out}]`)
  else chains.push(`${L('p0')}null${divider}[${out}]`)
}

/** A timed emoji sticker: input number of its PNG and when it shows (part-relative seconds). */
export interface StickerRef {
  a: number
  b: number
}

function tailChain(s: Settings, duration: number, base: string, stickers: StickerRef[] = []) {
  let fade = ''
  if (s.videoFade && duration > s.fadeSeconds * 2) {
    const d = s.fadeSeconds
    fade = `,fade=t=in:st=0:d=${d},fade=t=out:st=${(duration - d).toFixed(2)}:d=${d}`
  }
  if (!stickers.length) return `${base}[1:v]overlay=0:0,format=yuv420p${fade}[v]`
  // The overlay picture is (1 + n) frames tall: the overlay, then one slot per timed sticker.
  const n = stickers.length
  const slots = n + 1
  const chains = [
    `[1:v]split=${slots}${Array.from({ length: slots }, (_, i) => `[os${i}]`).join('')}`,
    `[os0]crop=iw:ih/${slots}:0:0[ovb]`,
    `${base}[ovb]overlay=0:0[so0]`,
  ]
  stickers.forEach((r, i) => {
    chains.push(`[os${i + 1}]crop=iw:ih/${slots}:0:ih*${i + 1}/${slots}[sk${i}]`)
    chains.push(`[so${i}][sk${i}]overlay=0:0:enable='between(t,${r.a.toFixed(3)},${r.b.toFixed(3)})'[so${i + 1}]`)
  })
  chains.push(`[so${stickers.length}]format=yuv420p${fade}[v]`)
  return chains.join(';')
}

/** Builds the -filter_complex graph: [0:v] = video, [1:v] = overlay PNG, output label [v]. */
export function buildFilterGraph(plan: LayoutPlan, s: Settings, duration: number, stickers: StickerRef[] = []): string {
  const chains: string[] = []
  layoutChains(plan, s, '[0:v]', 'base', '', chains, false)
  chains.push(tailChain(s, duration, '[base]', stickers))
  return chains.join(';')
}

/**
 * Several layouts in one part (e.g. Split Screen, then Center Crop). Every layout is built as its own
 * branch; each later branch is shown on top only during its time ranges (part-relative seconds).
 */
export function buildMultiLayoutGraph(branches: Array<{ plan: LayoutPlan; ranges: Array<[number, number]> }>, s: Settings, duration: number, stickers: StickerRef[] = []): string {
  const chains: string[] = []
  const n = branches.length
  chains.push(`[0:v]split=${n}${branches.map((_, i) => `[in${i}]`).join('')}`)
  branches.forEach((b, i) => layoutChains(b.plan, s, `[in${i}]`, `L${i}`, `b${i}`, chains, true))
  let cur = '[L0]'
  for (let i = 1; i < n; i++) {
    const on = branches[i].ranges.map(([a, b]) => `gte(t,${a.toFixed(3)})*lt(t,${b.toFixed(3)})`).join('+')
    chains.push(`${cur}[L${i}]overlay=0:0:enable='${on}'[m${i}]`)
    cur = `[m${i}]`
  }
  chains.push(tailChain(s, duration, cur, stickers))
  return chains.join(';')
}

/**
 * One section of a part with layout changes, made in its own ffmpeg run (input 0 = just that
 * section of the video). Only the layout: text, logo, stickers, fades and sound come in the final pass.
 * Doing each section on its own keeps memory small however long the part is (one run for a long
 * 4K part with many sections froze the engine).
 */
export function buildPieceGraph(plan: LayoutPlan, s: Settings): string {
  const chains: string[] = []
  layoutChains(plan, s, '[0:v]', 'v', 'pc', chains, true)
  return chains.join(';')
}

/** Final pass of a part with layout changes: the joined sections (input k), then overlay, stickers and fades. */
export function buildJoinedGraph(k: number, s: Settings, duration: number, stickers: StickerRef[] = []): string {
  return `[${k}:v]setpts=PTS-STARTPTS,format=yuv420p[pj];` + tailChain(s, duration, '[pj]', stickers)
}

export function buildArgs(opts: {
  inputPath: string
  overlayPath: string
  outputPath: string
  part: Part
  plan: LayoutPlan
  /** Prebuilt video graph (mixed layouts); otherwise built from plan. */
  videoGraph?: string
  settings: Settings
  hasAudio: boolean
  /** Sound for this part (from buildAudio). */
  audio: { inputs: string[]; graph: string | null; simple: string[] | null }
  /** Timed emoji stickers (their pictures are slots in the overlay PNG). */
  stickers?: StickerRef[]
  /** Encoder threads. Must stay small: ffmpeg.wasm multi-thread freezes if x264 asks for too many threads. */
  threads: number
  /** Extra input arguments after the overlay and sound (the joined sections of a part with layout changes). */
  extraInputs?: string[]
}): string[] {
  const { part, plan, settings: s } = opts
  const dur = part.end - part.start
  const q = QUALITY[s.quality]
  const helper = opts.threads > 1 ? '2' : '1'
  const args = [
    '-threads', helper,
    '-ss', part.start.toFixed(3),
    '-t', dur.toFixed(3),
    // Final pass of a part with layout changes: the picture comes from the joined sections, so the
    // source is only read for its sound (decoding its 4K picture made this pass ~25× slower).
    ...(opts.extraInputs ? ['-vn'] : []),
    '-i', opts.inputPath,
    '-threads', '1', // each input gets its own decoder threads, so limit the PNG input too
    '-i', opts.overlayPath,
    ...opts.audio.inputs,
    // The joined sections are decoded too: without a thread limit their decoder asks for one thread per
    // core, and ffmpeg.wasm multi-thread freezes (the export stopped at 88%).
    ...(opts.extraInputs ? ['-threads', helper, ...opts.extraInputs] : []),
    '-filter_complex_threads', helper,
    '-filter_complex', (opts.videoGraph ?? buildFilterGraph(plan, s, dur, opts.stickers ?? [])) + (opts.audio.graph ? ';' + opts.audio.graph : ''),
    '-map', '[v]',
  ]
  if (opts.audio.graph) {
    args.push('-map', '[aout]', '-c:a', 'aac', '-b:a', '160k')
  } else if (opts.audio.simple) {
    args.push('-map', '0:a:0?', '-c:a', 'aac', '-b:a', '128k')
    if (opts.audio.simple.length) args.push('-af', opts.audio.simple.join(','))
  } else {
    args.push('-an')
  }
  args.push(
    '-c:v', 'libx264', '-preset', q.preset, '-crf', String(q.crf), '-threads', String(opts.threads),
    // x264's own look-ahead threads crash ffmpeg.wasm multi-thread ("function signature mismatch"):
    // Best (veryfast) uses look-ahead, so it never finished. One look-ahead thread works and keeps the quality.
    '-x264-params', 'lookahead-threads=1',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    '-y', opts.outputPath,
  )
  return args
}
