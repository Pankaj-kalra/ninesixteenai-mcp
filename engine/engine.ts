import { FFmpeg, FFFSType } from '@ffmpeg/ffmpeg'
import { toBlobURL } from '@ffmpeg/util'
import { cdnEnabled, ffmpegBases } from './cdn'
import { buildArgs, buildJoinedGraph, buildMultiLayoutGraph, buildPieceGraph } from './filters'
import { layoutSpans, sectionSettings } from './layoutTimeline'
import { buildAudio, type MusicTrack, type VoiceTrack } from './audio'
import { buildPlan, type LayoutPlan } from './layout'
import { panelPath, shotZoom, zoomSteps, type AiMotion, type RegionKey } from './ai/track'
import { ensureLayerFonts, renderOverlayPng, stickerTimed } from './overlay'
import { outputSize } from './defaults'
import { FRAME_KEYS, type Part, type PartResult, type Settings, type SourceInfo } from './types'

export interface ProgressInfo {
  stage: 'loading' | 'processing' | 'done'
  partIndex: number // 1-based
  partCount: number
  partProgress: number // 0..1
  overall: number // 0..1
  message: string
}

let ffmpeg: FFmpeg | null = null
let loading: Promise<FFmpeg> | null = null
/** Goes up on every Cancel: a load or job started before it must stop (BUG-014). */
let generation = 0
/** Same text ffmpeg.wasm uses, so the app treats it as a normal Cancel. */
const CANCELLED = 'called FFmpeg.terminate()'
export let engineMode: 'multi-thread' | 'single-thread' | null = null

const logListeners = new Set<(line: string) => void>()

/** Downloads (once) and starts ffmpeg.wasm. Multi-thread when the page is cross-origin isolated. */
export function loadEngine(): Promise<FFmpeg> {
  if (ffmpeg) return Promise.resolve(ffmpeg)
  if (loading) return loading
  const gen = generation
  const p: Promise<FFmpeg> = (async () => {
    const forced = new URLSearchParams(location.search).get('engine') // ?engine=st or ?engine=mt for testing
    const canMt = typeof SharedArrayBuffer !== 'undefined' && self.crossOriginIsolated === true
    const mt = forced === 'st' ? false : canMt
    // From a free CDN first, our own copy last (see cdn.ts).
    let ff: FFmpeg | null = null
    let lastError: unknown = null
    for (const base of ffmpegBases(mt, location.origin, cdnEnabled(location.search))) {
      const attempt = new FFmpeg()
      attempt.on('log', ({ message }) => {
        if ((globalThis as { __nsDebug?: boolean }).__nsDebug) console.log('[ff]', message)
        logListeners.forEach((l) => l(message))
      })
      try {
        await attempt.load({
          coreURL: await toBlobURL(`${base}/ffmpeg-core.js`, 'text/javascript'),
          wasmURL: await toBlobURL(`${base}/ffmpeg-core.wasm`, 'application/wasm'),
          ...(mt ? { workerURL: await toBlobURL(`${base}/ffmpeg-core.worker.js`, 'text/javascript') } : {}),
        })
        ff = attempt
        break
      } catch (e) {
        lastError = e
        attempt.terminate()
        console.warn(`[engine] could not load the video engine from ${base}, trying the next copy`, e)
      }
    }
    if (!ff) throw lastError ?? new Error('The video engine could not be loaded.')
    // Cancelled while it was loading: drop this engine instead of handing it to the stopped job.
    if (gen !== generation) {
      ff.terminate()
      throw new Error(CANCELLED)
    }
    engineMode = mt ? 'multi-thread' : 'single-thread'
    ffmpeg = ff
    return ff
  })()
  loading = p
  p.catch(() => {
    if (loading === p) loading = null
  })
  return p
}

/** Stops any running job. The engine reloads automatically on the next run. */
export function cancelEngine() {
  generation++
  if (ffmpeg) ffmpeg.terminate()
  ffmpeg = null
  loading = null
}

function parseLogTime(line: string): number | null {
  const m = /time=\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(line)
  if (!m) return null
  return +m[1] * 3600 + +m[2] * 60 + parseFloat(m[3])
}

export async function processVideo(opts: {
  source: SourceInfo
  settings: Settings
  parts: Part[]
  /** Total number of parts for "Part 2/3" labels (defaults to parts.length). */
  totalParts?: number
  logo: HTMLImageElement | null
  /** AI Smart Crop / AI Split Screen paths to follow (if turned on). */
  motion?: AiMotion | null
  /** Added music and recorded voiceover. */
  music?: MusicTrack | null
  voice?: VoiceTrack | null
  onProgress: (p: ProgressInfo) => void
  onPartDone: (r: PartResult) => void
  baseName: string
}): Promise<void> {
  const { source, settings, parts, onProgress } = opts
  const total = parts.length
  const labelTotal = opts.totalParts ?? total
  const totalDur = parts.reduce((a, p) => a + (p.end - p.start), 0)
  let doneDur = 0
  const gen = generation
  /** Stops here if Cancel was pressed since this job started. */
  const check = () => {
    if (gen !== generation) throw new Error(CANCELLED)
  }

  onProgress({ stage: 'loading', partIndex: 0, partCount: total, partProgress: 0, overall: 0, message: 'Loading the video engine (first time ~30 MB)…' })
  const ff = await loadEngine()
  check()

  const { W, H } = outputSize(settings.aspect, settings.resolution)
  const plan = buildPlan(settings, source.width, source.height, W, H)
  await ensureLayerFonts(settings, labelTotal)

  // Mount the file instead of copying it into memory, so large videos work.
  const dir = '/input'
  try {
    await ff.createDir(dir)
  } catch {
    /* already exists */
  }
  // Music and voice get fixed names so they never clash with the video's name.
  const ext = (n: string, d: string) => (/\.([a-z0-9]{2,4})$/i.exec(n)?.[1] ?? d).toLowerCase()
  const musicFile = opts.music ? new File([opts.music.file], `ns-music.${ext(opts.music.name, 'mp3')}`) : null
  const voiceFile = opts.voice ? new File([opts.voice.blob], `ns-voice.${opts.voice.ext}`) : null
  const files = [source.file, ...(musicFile ? [musicFile] : []), ...(voiceFile ? [voiceFile] : [])]
  await ff.mount(FFFSType.WORKERFS, { files }, dir)
  const inputPath = `${dir}/${source.file.name}`

  try {
    // Does the video have sound?
    let hasAudio = false
    let fps = 0
    const probe = (l: string) => {
      if (/Stream #0:\d+.*Audio:/.test(l)) hasAudio = true
      const f = /Stream #0:\d+.*Video:.*?, ([\d.]+) fps/.exec(l)
      if (f && !fps) fps = parseFloat(f[1])
    }
    logListeners.add(probe)
    await ff.exec(['-hide_banner', '-i', inputPath])
    logListeners.delete(probe)

    for (const part of parts) {
      check()
      const dur = part.end - part.start
      const report = (frac: number) =>
        onProgress({
          stage: 'processing',
          partIndex: part.index,
          partCount: total,
          partProgress: frac,
          overall: (doneDur + frac * dur) / totalDur,
          message: total === 1 ? `Making part ${part.index}…` : `Making part ${part.index} of ${total}…`,
        })
      report(0)

      // Which layout(s) this part uses (layouts can change during the video).
      // Each section has its own layout AND framing (crop box, split boxes, position).
      const spans = layoutSpans(settings, part.start, part.end)
      const sP = sectionSettings(settings, spans[0].seg)
      const planP = spans.length === 1 ? buildPlan(sP, source.width, source.height, W, H) : plan
      let videoGraph: string | undefined
      let overlayPlan = planP
      /** Sections of this part (source seconds), made one by one and joined (parts with layout changes). */
      let piecewise: Array<{ sL: Settings; a: number; b: number }> | null = null
      let multi: Array<{ plan: LayoutPlan; ranges: Array<[number, number]> }> | null = null
      // AI zoom per shot: cut every section where a followed panel's zoom changes, and frame each piece
      // at its own zoom. Every frame is still made only once (pieces are cut out and joined back).
      // Several sections: one piece per section (and per AI zoom step), each framed once, joined back.
      // Every frame is made only once, however many sections there are (the old way framed the whole
      // part once per section look, which got very slow with AI Auto Layout).
      const pieces = shotPieces(settings, spans, opts.motion) ?? (spans.length > 1 ? spans.map((x) => ({ sL: sectionSettings(settings, x.seg), a: x.a, b: x.b })) : null)
      if (pieces) {
        // Piece edges on whole frames, so every frame is in exactly one piece and the sound stays in sync.
        const snap = (t: number) => (fps > 0 ? Math.round((t - part.start) * fps) / fps + part.start : t)
        const edges = pieces.map((x, i) => (i === 0 ? part.start : snap(x.a)))
        const cut = pieces
          .map((x, i) => ({ ...x, a: edges[i], b: i + 1 < pieces.length ? edges[i + 1] : part.end }))
          .filter((x) => x.b - x.a > 1e-3)
        // The split line is drawn with each Split Screen section, not in the overlay picture.
        overlayPlan = { ...buildPlan(cut[0].sL, source.width, source.height, W, H), dividerY: null }
        piecewise = cut
      } else if (spans.length > 1) {
        // One branch per distinct look; sections that look the same share a branch.
        const looks = new Map<string, { sL: Settings; ranges: Array<[number, number]> }>()
        for (const x of spans) {
          const sL = sectionSettings(settings, x.seg)
          const key = JSON.stringify([sL.layout, ...FRAME_KEYS.map((k) => sL[k])])
          if (!looks.has(key)) looks.set(key, { sL, ranges: [] })
          looks.get(key)!.ranges.push([x.a - part.start, x.b - part.start])
        }
        const branches = [...looks.values()].map(({ sL, ranges }) => ({
          plan: withPaths(buildPlan(sL, source.width, source.height, W, H), sL, opts.motion, source, part),
          ranges,
        }))
        multi = branches
        // The split line is drawn inside the split branch instead of the overlay picture.
        overlayPlan = { ...branches[0].plan, dividerY: null }
      }
      // Timed emoji stickers: drawn as extra slots in the overlay picture, shown by ffmpeg only on time (max 12 per part).
      const timed = (settings.stickers ?? [])
        .filter((st) => stickerTimed(st) && (st.part == null || st.part === part.index))
        .map((st) => ({ st, a: Math.max(0, (st.from ?? part.start) - part.start), b: Math.min(dur, (st.to ?? part.end) - part.start) }))
        .filter((x) => x.b > x.a)
        .slice(0, 12)
      const png = await renderOverlayPng(overlayPlan, sP, { index: part.index, total: labelTotal }, opts.logo, timed.map((x) => x.st))
      await ff.writeFile('/ov.png', png)
      const stickers = timed.map((x) => ({ a: x.a, b: x.b }))

      // Progress: how far the current ffmpeg run is (seconds) → share of this part.
      let progressOf = (t: number) => t / dur
      const onLog = (l: string) => {
        const t = parseLogTime(l)
        if (t != null) report(Math.min(1, progressOf(t)))
      }
      logListeners.add(onLog)
      const out = `/part${part.index}.mp4`
      // More than ~6 encoder threads gives no speed-up and risks freezing ffmpeg.wasm.
      const threads = engineMode === 'multi-thread' ? Math.min(6, Math.max(2, (navigator.hardwareConcurrency || 4) - 2)) : 1
      const partPlan = spans.length === 1 ? withPaths(planP, sP, opts.motion, source, part) : planP
      const audio = buildAudio({
        settings,
        part,
        parts,
        hasAudio,
        music: opts.music && musicFile ? { path: `${dir}/${musicFile.name}`, duration: opts.music.duration } : null,
        voice: opts.voice && voiceFile ? { path: `${dir}/${voiceFile.name}`, start: opts.voice.start, duration: opts.voice.duration } : null,
      })
      let extraInputs: string[] | undefined
      const pieceFiles: string[] = []
      if (piecewise) {
        // 1) Each section on its own (only its frames in memory), at the output size.
        let doneT = 0
        for (let i = 0; i < piecewise.length; i++) {
          const x = piecewise[i]
          const len = x.b - x.a
          const sub: Part = { index: part.index, start: x.a, end: x.b }
          const planX = withPaths(buildPlan(x.sL, source.width, source.height, W, H), x.sL, opts.motion, source, sub)
          const file = `/pc${part.index}_${i}.mp4`
          const before = doneT
          progressOf = (t) => (0.88 * (before + Math.min(len, t))) / dur
          const pieceArgs = [
            '-threads', threads > 1 ? '2' : '1',
            '-ss', x.a.toFixed(4),
            '-t', len.toFixed(4),
            '-i', inputPath,
            // Few filter threads, like the normal export: ffmpeg.wasm freezes with one per CPU core.
            '-filter_complex_threads', threads > 1 ? '2' : '1',
            '-filter_complex', buildPieceGraph(planX, x.sL),
            '-map', '[v]', '-an',
            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-threads', String(threads), '-x264-params', 'lookahead-threads=1',
            '-pix_fmt', 'yuv420p', '-y', file,
          ]
          const c = await ff.exec(pieceArgs)
          if (c !== 0) throw new Error(`The video engine failed on part ${part.index} (section ${i + 1}, code ${c}).`)
          pieceFiles.push(file)
          doneT += len
        }
        // 2) Joined, then text, logo, stickers, fades and sound in one final pass.
        await ff.writeFile('/pieces.txt', pieceFiles.map((f) => `file '${f}'`).join('\n'))
        const joinedInput = 2 + audio.inputs.filter((x) => x === '-i').length
        extraInputs = ['-f', 'concat', '-safe', '0', '-i', '/pieces.txt']
        videoGraph = buildJoinedGraph(joinedInput, settings, dur, stickers)
        progressOf = (t) => 0.88 + (0.12 * t) / dur
      } else if (multi) videoGraph = buildMultiLayoutGraph(multi, settings, dur, stickers)
      const args = buildArgs({ inputPath, overlayPath: '/ov.png', outputPath: out, part, plan: partPlan, videoGraph, settings: sP, hasAudio, audio, threads, stickers, extraInputs })
      if ((globalThis as { __nsDebug?: boolean }).__nsDebug) console.log('[ff-args]', JSON.stringify(args))
      const code = await ff.exec(args)
      logListeners.delete(onLog)
      for (const f of [...pieceFiles, ...(pieceFiles.length ? ['/pieces.txt'] : [])]) await ff.deleteFile(f).catch(() => {})
      if (code !== 0) throw new Error(`The video engine failed on part ${part.index} (code ${code}).`)

      const data = (await ff.readFile(out)) as Uint8Array
      await ff.deleteFile(out)
      const blob = new Blob([data.slice().buffer], { type: 'video/mp4' })
      const name = `${opts.baseName}_part${String(part.index).padStart(2, '0')}.mp4`
      check()
      opts.onPartDone({ index: part.index, start: part.start, end: part.end, blob, url: URL.createObjectURL(blob), name })
      doneDur += dur
    }
    check()
    onProgress({ stage: 'done', partIndex: total, partCount: total, partProgress: 1, overall: 1, message: 'All done!' })
  } finally {
    try {
      await ff.unmount(dir)
    } catch {
      /* engine may have been cancelled */
    }
  }
}

/**
 * Sections cut further where the AI zoom of a followed panel changes (one zoom per shot).
 * Null when nothing changes zoom, so the usual (proven) way is used.
 */
function shotPieces(settings: Settings, spans: Array<{ a: number; b: number; seg: number }>, motion: AiMotion | null | undefined): Array<{ sL: Settings; a: number; b: number }> | null {
  if (!motion) return null
  const out: Array<{ sL: Settings; a: number; b: number }> = []
  let zoomed = false
  for (const x of spans) {
    const sL = sectionSettings(settings, x.seg)
    const keys: RegionKey[] = sL.layout === 'crop' ? ['crop'] : sL.layout === 'split' ? ['splitTop', 'splitBottom'] : []
    const steps = keys.map((k) => (motion[k] ? zoomSteps(motion[k]!, x.a, x.b) : [{ t: x.a, zm: 1 }]))
    // All the times where any panel's zoom changes, at least 0.2 s apart (a shorter bit joins the one before).
    const times = [...new Set(steps.flat().map((q) => q.t))].sort((p, q) => p - q).filter((t, i, arr) => i === 0 || (t - arr[i - 1] >= 0.2 && x.b - t >= 0.2))
    times.forEach((t, i) => {
      const b = i + 1 < times.length ? times[i + 1] : x.b
      const piece: Settings = { ...sL }
      keys.forEach((k, j) => {
        const zm = [...steps[j]].reverse().find((q) => q.t <= t + 1e-6)?.zm ?? 1
        if (Math.abs(zm - 1) > 0.02) {
          zoomed = true
          piece[k] = { ...sL[k], zoom: shotZoom(sL[k].zoom, zm) }
        }
      })
      out.push({ sL: piece, a: t, b })
    })
  }
  return zoomed ? out : null
}

/** Adds the AI camera path for this part to each panel that follows the action. */
function withPaths(plan: LayoutPlan, s: Settings, motion: AiMotion | null | undefined, source: SourceInfo, part: Part, from = part.start, to = part.end): LayoutPlan {
  if (!motion) return plan
  const keys: RegionKey[] = s.layout === 'crop' ? ['crop'] : s.layout === 'split' ? ['splitTop', 'splitBottom'] : []
  return {
    ...plan,
    panels: plan.panels.map((p, i) => {
      const key = keys[i]
      const track = key ? motion[key] : undefined
      if (!track || !track.segs.length) return p
      return { ...p, path: panelPath(track, s[key], p.dst.w / p.dst.h, source.width, source.height, part.start, part.end, from, to) }
    }),
  }
}

/** Subscribe to raw ffmpeg log lines (for the "details" panel). */
export function onEngineLog(fn: (line: string) => void): () => void {
  logListeners.add(fn)
  return () => logListeners.delete(fn)
}
