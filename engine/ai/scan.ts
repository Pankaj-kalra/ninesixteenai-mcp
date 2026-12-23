/**
 * In-browser AI scan: looks through the video and notes where people (and other main
 * subjects) are, plus where the video cuts to a new shot. Uses Google MediaPipe's object
 * detector, which runs on the user's own device. Nothing is uploaded.
 */
import type { ObjectDetector } from '@mediapipe/tasks-vision'
import type { Det, Sample, Scan } from './track'

import { aiSources, cdnEnabled } from '../cdn'

/** Things worth following when there are no people in the frame. */
const OTHER = new Set([
  'car', 'motorcycle', 'bicycle', 'bus', 'truck', 'boat', 'airplane', 'train',
  'dog', 'cat', 'horse', 'bird', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe',
  'teddy bear', 'sports ball', 'kite', 'frisbee', 'skateboard', 'surfboard',
])

let detector: Promise<ObjectDetector> | null = null

/** Downloads (once) and starts the AI model. Uses the graphics card when it can. */
export function loadDetector(): Promise<ObjectDetector> {
  if (detector) return detector
  detector = (async () => {
    const { FilesetResolver, ObjectDetector } = await import('@mediapipe/tasks-vision')
    // From a free CDN first, our own copy last (see cdn.ts).
    let lastError: unknown = null
    for (const src of aiSources(location.origin, cdnEnabled(location.search))) {
      try {
        const files = await FilesetResolver.forVisionTasks(src.wasm)
        const make = (delegate: 'GPU' | 'CPU') =>
          ObjectDetector.createFromOptions(files, {
            baseOptions: { modelAssetPath: src.model, delegate },
            runningMode: 'IMAGE',
            scoreThreshold: 0.3,
            maxResults: 12,
          })
        try {
          return await make('GPU')
        } catch {
          return await make('CPU')
        }
      } catch (e) {
        lastError = e
        console.warn(`[ai] could not load the AI from ${src.wasm}, trying the next copy`, e)
      }
    }
    throw lastError ?? new Error('The AI could not be loaded.')
  })()
  detector.catch(() => {
    detector = null
  })
  return detector
}

// ---------------------------------------------------------------- frame fingerprints

const SIG_W = 32
const SIG_H = 18

interface Sig {
  luma: Float32Array
  hist: Float32Array
}

function signature(ctx: CanvasRenderingContext2D, src: CanvasImageSource): Sig {
  ctx.drawImage(src, 0, 0, SIG_W, SIG_H)
  const d = ctx.getImageData(0, 0, SIG_W, SIG_H).data
  const luma = new Float32Array(SIG_W * SIG_H)
  const hist = new Float32Array(64)
  for (let i = 0; i < luma.length; i++) {
    const r = d[i * 4]
    const g = d[i * 4 + 1]
    const b = d[i * 4 + 2]
    luma[i] = 0.299 * r + 0.587 * g + 0.114 * b
    hist[(r >> 6) * 16 + (g >> 6) * 4 + (b >> 6)] += 1 / luma.length
  }
  return { luma, hist }
}

function sigDist(a: Sig, b: Sig) {
  let mad = 0
  for (let i = 0; i < a.luma.length; i++) mad += Math.abs(a.luma[i] - b.luma[i])
  let h = 0
  for (let i = 0; i < 64; i++) h += Math.abs(a.hist[i] - b.hist[i])
  return { mad: mad / a.luma.length, hist: h / 2 }
}

/**
 * A new shot: the picture changes a lot AND its colors change a lot (a fast pan only does the first).
 * Measured on real videos: colour change 0.28–0.38 at cuts between similar-looking shots (same sky,
 * trees, ground), at most ~0.10 inside a shot even with fast motion; 0.2 sits safely in between.
 */
const isCut = (a: Sig, b: Sig) => {
  const d = sigDist(a, b)
  return d.hist > 0.2 && d.mad > 22
}
const closeness = (a: Sig, b: Sig) => {
  const d = sigDist(a, b)
  return d.hist + d.mad / 100
}

// ---------------------------------------------------------------- detection

function colorPrint(img: ImageData, x: number, y: number, w: number, h: number): number[] {
  // Clothes area: middle of the box, upper half of the body.
  const x0 = Math.max(0, Math.floor((x + w * 0.3) * img.width))
  const x1 = Math.min(img.width, Math.ceil((x + w * 0.7) * img.width))
  const y0 = Math.max(0, Math.floor((y + h * 0.2) * img.height))
  const y1 = Math.min(img.height, Math.ceil((y + h * 0.6) * img.height))
  const hist = new Array(64).fill(0)
  let n = 0
  const step = Math.max(1, Math.floor(Math.min(x1 - x0, y1 - y0) / 24))
  for (let yy = y0; yy < y1; yy += step)
    for (let xx = x0; xx < x1; xx += step) {
      const i = (yy * img.width + xx) * 4
      hist[(img.data[i] >> 6) * 16 + (img.data[i + 1] >> 6) * 4 + (img.data[i + 2] >> 6)]++
      n++
    }
  return hist.map((v) => Math.round((v / Math.max(1, n)) * 1000) / 1000)
}

function detectFrame(det: ObjectDetector, canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): Det[] {
  const W = canvas.width
  const H = canvas.height
  const res = det.detect(canvas)
  const img = ctx.getImageData(0, 0, W, H)
  const out: Det[] = []
  for (const d of res.detections) {
    const cat = d.categories[0]
    const bb = d.boundingBox
    if (!cat || !bb) continue
    const name = cat.categoryName
    const person = name === 'person'
    if (!person && !OTHER.has(name)) continue
    const x = Math.max(0, bb.originX / W)
    const y = Math.max(0, bb.originY / H)
    const w = Math.min(1 - x, bb.width / W)
    const h = Math.min(1 - y, bb.height / H)
    if (w < 0.01 || h < 0.02) continue
    // Ignore boxes that are basically the whole frame (usually a mistake).
    if (w > 0.95 && h > 0.95) continue
    out.push({ x, y, w, h, score: cat.score, person, kind: name, hist: colorPrint(img, x, y, w, h) })
  }
  return out
}

// ---------------------------------------------------------------- the scan

export interface ScanProgress {
  /** 0..1 */
  done: number
  message: string
}

function waitEvent(el: HTMLMediaElement, name: string, ms = 8000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      el.removeEventListener(name, ok)
      reject(new Error(`Video did not respond (${name}).`))
    }, ms)
    const ok = () => {
      window.clearTimeout(timer)
      el.removeEventListener(name, ok)
      resolve()
    }
    el.addEventListener(name, ok)
  })
}

async function seek(v: HTMLVideoElement, t: number) {
  if (Math.abs(v.currentTime - t) < 1e-3 && v.readyState >= 2) return
  const p = waitEvent(v, 'seeked')
  v.currentTime = t
  await p
}

const aborted = () => new DOMException('Scan stopped', 'AbortError')

/**
 * Scans [start, end] of the video. Plays a hidden copy of the video fast and looks at
 * frames as they go by (much faster than jumping frame to frame), then pins down each shot
 * change to within a frame. Falls back to jumping if the browser can't do that.
 */
export async function scanVideo(opts: {
  url: string
  width: number
  height: number
  start: number
  end: number
  signal: AbortSignal
  onProgress: (p: ScanProgress) => void
}): Promise<Scan> {
  const { start, end, signal, onProgress } = opts
  onProgress({ done: 0, message: 'Loading the AI model (first time ~25 MB)…' })
  const det = await loadDetector()
  if (signal.aborted) throw aborted()

  const v = document.createElement('video')
  v.muted = true
  v.playsInline = true
  v.preload = 'auto'
  // Kept on the page (tiny, invisible) so the browser keeps delivering frames.
  v.style.cssText = 'position:fixed;right:0;bottom:0;width:4px;height:4px;opacity:0.01;pointer-events:none;z-index:-1'
  document.body.appendChild(v)
  v.src = opts.url

  // Analysis picture: 640 px wide is plenty for the AI and fast to read.
  const aw = 640
  const ah = Math.max(2, Math.round((aw * opts.height) / opts.width))
  const canvas = document.createElement('canvas')
  canvas.width = aw
  canvas.height = ah
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const sigCanvas = document.createElement('canvas')
  sigCanvas.width = SIG_W
  sigCanvas.height = SIG_H
  const sigCtx = sigCanvas.getContext('2d', { willReadFrequently: true })!

  const dur = Math.max(0.1, end - start)
  // About 3 looks per second for short videos, fewer for very long ones (max ~1200 looks).
  const step = Math.min(2, Math.max(0.33, dur / 1200))
  const samples: Sample[] = []
  const rough: Array<{ a: number; b: number; sa: Sig; sb: Sig }> = []

  const look = (t: number) => {
    ctx.drawImage(v, 0, 0, aw, ah)
    samples.push({ t, dets: detectFrame(det, canvas, ctx) })
  }

  try {
    await waitEvent(v, 'loadeddata', 15000)
    await seek(v, start)
    if (signal.aborted) throw aborted()
    // Warm the AI up on this frame first: its very first look is slow, and the video must not run
    // on meanwhile (that skipped the first seconds of the video).
    ctx.drawImage(v, 0, 0, aw, ah)
    det.detect(canvas)

    // Two ways to look through the video:
    //  - fast: play a hidden copy quickly and look at frames as they go by (needs the tab in view,
    //    because browsers pause video in background tabs);
    //  - steady: jump to each moment. Slower, but keeps working while the user is in another tab.
    // The scan switches between them whenever the tab is hidden or shown, and never starts over.
    let canPlayScan = 'requestVideoFrameCallback' in HTMLVideoElement.prototype
    let nextT = start
    /** Recent frame fingerprints (last ~1.5 s, in time order) for spotting soft shot changes. */
    let recent: Array<{ t: number; sig: Sig }> = []
    /**
     * A new frame: is there a shot change since the previous one (hard cut), or since about
     * 0.6 s ago (a fade or dissolve, where no two frames in a row differ much)?
     */
    const noteFrame = (t: number, sig: Sig) => {
      const prev = recent[recent.length - 1]
      // Jumped in time (seek, new pass): start over.
      if (prev && (t <= prev.t || t - prev.t > 1.5)) recent = []
      const p = recent[recent.length - 1]
      if (p && isCut(p.sig, sig)) rough.push({ a: p.t, b: t, sa: p.sig, sb: sig })
      else {
        const old = [...recent].reverse().find((r) => t - r.t >= 0.5 && t - r.t <= 1.2)
        const lastCut = rough[rough.length - 1]
        if (old && isCut(old.sig, sig) && !(lastCut && lastCut.b > old.t)) rough.push({ a: old.t, b: t, sa: old.sig, sb: sig })
      }
      recent.push({ t, sig })
      while (recent.length && t - recent[0].t > 1.5) recent.shift()
    }
    const report = (t: number) => {
      const done = Math.min(0.95, Math.max(0, ((t - start) / dur) * 0.95))
      onProgress({ done, message: document.hidden ? 'AI is looking for people (in the background)…' : 'AI is looking for people…' })
    }

    /** Fast way, from `from` until the end, the tab is hidden, or frames stop coming. */
    const playScan = (from: number) =>
      new Promise<{ t: number; why: 'end' | 'hidden' | 'noframes' }>((resolve, reject) => {
        let at = from
        let gotFrame = false
        let finished = false
        const finish = (why: 'end' | 'hidden' | 'noframes') => {
          if (finished) return
          finished = true
          v.pause()
          document.removeEventListener('visibilitychange', onVis)
          window.clearInterval(watch)
          resolve({ t: at, why })
        }
        const onVis = () => {
          if (document.hidden) finish('hidden')
        }
        document.addEventListener('visibilitychange', onVis)
        const startedAt = performance.now()
        const watch = window.setInterval(() => {
          if (signal.aborted) {
            finished = true
            v.pause()
            document.removeEventListener('visibilitychange', onVis)
            window.clearInterval(watch)
            reject(aborted())
            return
          }
          // No frames coming in: this browser can't do it this way, use the steady way.
          if (!gotFrame && performance.now() - startedAt > 3000) finish('noframes')
          if (v.ended) {
            at = end
            finish('end')
          }
        }, 250)

        const onFrame = (_now: number, meta: VideoFrameCallbackMetadata) => {
          if (finished) return
          gotFrame = true
          const t = meta.mediaTime
          at = t
          const sig = signature(sigCtx, v)
          noteFrame(t, sig)
          if (t >= nextT) {
            look(t)
            nextT = t + step
          }
          report(t)
          if (t >= end) finish('end')
          else v.requestVideoFrameCallback(onFrame)
        }
        v.requestVideoFrameCallback(onFrame)
        v.playbackRate = opts.width * opts.height > 2560 * 1440 ? 3 : 4
        v.play().catch(() => finish('noframes'))
      })

    /** Steady way, from `from` until the end, or until the fast way can be used again. */
    const seekScan = async (from: number): Promise<number> => {
      let t = Math.max(from, nextT)
      while (t <= end) {
        if (signal.aborted) throw aborted()
        if (canPlayScan && !document.hidden) return t
        await seek(v, t)
        const sig = signature(sigCtx, v)
        noteFrame(t, sig)
        look(t)
        nextT = t + step
        report(t)
        t += step
      }
      return end
    }

    let pos = start
    while (pos < end - 1e-3) {
      if (signal.aborted) throw aborted()
      if (canPlayScan && !document.hidden) {
        await seek(v, pos)
        const r = await playScan(pos)
        if (r.why === 'noframes') canPlayScan = false
        pos = r.why === 'end' ? end : Math.max(pos, r.t)
      } else {
        pos = await seekScan(pos)
      }
    }

    // Safety net: look again, frame by frame, at any part the fast way skipped (the AI was busy while
    // the video played on), so every moment of the video is looked at.
    samples.sort((x, y) => x.t - y.t)
    const gapMax = Math.max(1.2, step * 3)
    const edgesT = [start, ...samples.map((x) => x.t), end]
    const gaps: Array<{ a: number; b: number }> = []
    for (let i = 0; i < edgesT.length - 1; i++) if (edgesT[i + 1] - edgesT[i] > gapMax) gaps.push({ a: edgesT[i], b: edgesT[i + 1] })
    if (gaps.length) {
      // The coarse shot changes over those skipped parts are found again, finely, below.
      for (let i = rough.length - 1; i >= 0; i--) if (rough[i].b - rough[i].a > gapMax) rough.splice(i, 1)
      const total = gaps.reduce((m, g) => m + (g.b - g.a), 0)
      let doneT = 0
      for (const g of gaps) {
        // Both edges (only to find shot changes there) and the moments in between (looked at by the AI).
        const pts: Array<{ t: number; lookAt: boolean }> = [{ t: g.a, lookAt: false }]
        for (let t = g.a + step; t < g.b - step / 2; t += step) pts.push({ t, lookAt: true })
        pts.push({ t: Math.min(g.b, end - 1e-3), lookAt: false })
        recent = []
        for (const p of pts) {
          if (signal.aborted) throw aborted()
          await seek(v, p.t)
          noteFrame(p.t, signature(sigCtx, v))
          if (p.lookAt) look(p.t)
        }
        doneT += g.b - g.a
        onProgress({ done: Math.min(0.95, 0.9 + (0.05 * doneT) / total), message: 'Looking at skipped moments…' })
      }
    }

    // Pin down each shot change to within a frame by jumping in between.
    const cuts: number[] = []
    for (let i = 0; i < rough.length; i++) {
      if (signal.aborted) throw aborted()
      let { a, b } = rough[i]
      const { sa, sb } = rough[i]
      for (let k = 0; k < 6 && b - a > 1 / 60; k++) {
        const m = (a + b) / 2
        await seek(v, m)
        const s = signature(sigCtx, v)
        if (closeness(s, sa) <= closeness(s, sb)) a = m
        else b = m
      }
      cuts.push((a + b) / 2)
      onProgress({ done: 0.95 + (0.05 * (i + 1)) / rough.length, message: 'Finding scene changes…' })
    }

    samples.sort((x, y) => x.t - y.t)
    onProgress({ done: 1, message: 'Done' })
    return { start, end, samples, cuts, srcW: opts.width, srcH: opts.height }
  } finally {
    v.pause()
    v.removeAttribute('src')
    v.load()
    v.remove()
  }
}
