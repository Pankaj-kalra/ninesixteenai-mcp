/** The hidden page: the website's own video code, driven by the MCP server through window.ns. */
import './fonts.css'
import { processVideo } from '../engine/engine'
import { scanVideo } from '../engine/ai/scan'
import { directLayout, subjectsOf, defaultDirectorOptions } from '../engine/ai/director'
import { mergeScans, type Scan } from '../engine/ai/track'
import { analyseVideo } from '../engine/autoTrim'
import { applyLayout, needsAi, partsOf, rangesOf, toSettings } from './plan'
import type { Part } from '../engine/types'

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Src { url: string; name: string; width: number; height: number; duration: number }
declare global {
  interface Window {
    nsProgress: (p: { done: number; message: string }) => void
    ns: unknown
  }
}
const r2 = (v: number) => Math.round(v * 100) / 100

/** Can this browser play the file? (If not, the server makes a small copy for the AI to look at.) */
async function canPlay(url: string): Promise<boolean> {
  const v = document.createElement('video')
  v.muted = true
  v.preload = 'auto'
  const ok = await new Promise<boolean>((res) => {
    v.onloadeddata = () => res(v.videoWidth > 0)
    v.onerror = () => res(false)
    setTimeout(() => res(false), 15000)
    v.src = url
  })
  v.removeAttribute('src')
  v.load()
  return ok
}

async function scan(src: Src, ranges: Array<[number, number]>, old: Scan | null): Promise<Scan> {
  let all = old
  const total = ranges.reduce((a, [x, y]) => a + (y - x), 0)
  let before = 0
  for (const [a, b] of ranges) {
    const got = await scanVideo({
      url: src.url, width: src.width, height: src.height, start: a, end: Math.min(b, src.duration - 0.05),
      signal: new AbortController().signal,
      onProgress: (p) => window.nsProgress({ done: (before + p.done * (b - a)) / total, message: p.message }),
    })
    all = mergeScans(all, got)
    before += b - a
  }
  return all!
}

/** What the AI saw, in a form a language model can use. */
function describe(sc: Scan, ranges: Array<[number, number]>) {
  const o = defaultDirectorOptions(sc.srcW, sc.srcH)
  return ranges.flatMap(([a, b]) => {
    const d = directLayout(sc, a, b)
    return d.sections.map((x) => {
      const inside = sc.samples.filter((q) => q.t >= x.start && q.t < x.end)
      const counts = inside.map((q) => subjectsOf(q.dets, o).length).sort((p, q) => p - q)
      const kinds: Record<string, number> = {}
      for (const q of inside) for (const k of new Set(q.dets.map((d2) => d2.kind ?? 'person'))) kinds[k] = (kinds[k] ?? 0) + 1
      return {
        start: x.start, end: x.end, suggested_layout: x.layout, reason: x.why,
        usual_number_of_subjects: counts[Math.floor(counts.length / 2)] ?? 0,
        seen: Object.entries(kinds).filter(([, n]) => n >= inside.length * 0.2).sort((p, q) => q[1] - p[1]).map(([k]) => k),
      }
    })
  })
}

async function deadEnds(src: Src) {
  const file = { size: Number((await fetch(src.url, { method: 'HEAD' })).headers.get('content-length')), arrayBuffer: () => fetch(src.url).then((r) => r.arrayBuffer()) } as unknown as File
  return analyseVideo({ url: src.url, file, duration: src.duration })
}

async function loadLogo(url: string | null) {
  if (!url) return null
  const img = new Image()
  img.src = url
  await img.decode().catch(() => {
    throw new Error('The logo picture could not be read. Use a PNG, JPG or WebP file.')
  })
  return img
}

/** Which parts an option set gives, and which ranges the AI must look at. No video is made. */
function prepare(src: Src, o: any) {
  const s = toSettings(o, null)
  const parts = partsOf(s, o, src.duration)
  return { parts, ai: needsAi(o), ranges: rangesOf(parts) }
}

async function make(job: { src: Src; options: any; scan: Scan | null; logoUrl: string | null; music: { name: string; duration: number } | null; voice: { ext: string; duration: number; start: number } | null; previewTimes: number[] | null }) {
  const { src, options: o } = job
  const s = toSettings(o, job.logoUrl)
  const all = partsOf(s, o, src.duration)
  const got = applyLayout(s, o, job.scan, rangesOf(all), src.duration, src.width, src.height)
  let parts: Part[] = all
  if (job.previewTimes) {
    Object.assign(s, { videoFade: false, audioFade: false, mute: true, resolution: 540, quality: 'fast' })
    // A picture is made the same way as the video: as a tiny part at that moment.
    parts = job.previewTimes.map((t) => {
      const p = all.find((x) => t >= x.start && t < x.end)
      if (!p) throw new Error(`${t} s is not inside any of the Shorts. They cover: ${all.map((x) => `${x.start}–${x.end}`).join(', ')} s.`)
      const a = Math.max(p.start, Math.min(t, p.end - 0.25))
      return { index: p.index, start: a, end: a + 0.2 }
    })
  }
  const dummy = (name: string) => new File([], name)
  await processVideo({
    source: { file: dummy(src.name), url: src.url, width: src.width, height: src.height, duration: src.duration },
    settings: s,
    parts,
    totalParts: all.length,
    logo: await loadLogo(job.logoUrl),
    motion: got.motion,
    music: job.music && !job.previewTimes ? { file: dummy(job.music.name), url: '', name: job.music.name, duration: job.music.duration, peaks: [] } : null,
    voice: job.voice && !job.previewTimes ? { blob: new Blob([]), url: '', start: job.voice.start, duration: job.voice.duration, ext: job.voice.ext } : null,
    baseName: 'short',
    onProgress: (p) => window.nsProgress({ done: p.overall, message: p.message }),
    onPartDone: () => {},
  })
  return {
    shorts: all.map((p) => ({ index: p.index, start: r2(p.start), end: r2(p.end) })),
    layout: got.sections.map((x) => ({ start: r2(x.start), end: r2(x.end), layout: x.layout, ...(x.why ? { reason: x.why } : {}), ai_follows: x.follow && (x.layout === 'crop' || x.layout === 'split') })),
    notes: got.notes,
  }
}

window.ns = { canPlay, scan, describe, deadEnds, prepare, make }
