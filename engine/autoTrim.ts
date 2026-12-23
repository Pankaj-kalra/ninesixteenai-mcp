// AI auto-trim: finds a dead start (black or frozen picture, silence) and a dead end, in the browser.
// Pictures are sampled from a hidden copy of the video, from the start and from the end, one per second,
// until real activity is found, so a video that starts right away is checked in about a second.
// Sound is analysed too when the file is small enough to decode safely.

export interface AutoTrimResult {
  /** Where the useful part starts / ends, in seconds. */
  start: number
  end: number
  /** True when there is something worth cutting at the start / end. */
  cutStart: boolean
  cutEnd: boolean
  /** True when the sound was analysed too. */
  usedAudio: boolean
}

const W = 48
const H = 27
const BLACK = 18 // mean brightness (0-255) under which a frame counts as black
const STILL = 1.0 // mean change between two frames under which the picture counts as frozen
const MIN_CUT = 2 // only suggest cutting at least this many seconds
const MARGIN = 0.3
const AUDIO_LIMIT = 200 * 1024 * 1024
const SILENCE = 0.008 // RMS under which a 0.25 s window counts as silent

const seekTo = (v: HTMLVideoElement, t: number) =>
  new Promise<void>((res) => {
    const done = () => {
      v.removeEventListener('seeked', done)
      res()
    }
    v.addEventListener('seeked', done)
    v.currentTime = Math.max(0, Math.min(v.duration - 0.05, t))
    setTimeout(done, 3000)
  })

export async function analyseVideo(opts: {
  url: string
  file: File
  duration: number
  signal?: AbortSignal
  onProgress?: (p: number, label: string) => void
}): Promise<AutoTrimResult> {
  const { url, file, duration, signal, onProgress } = opts
  const abort = () => {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
  }

  const v = document.createElement('video')
  v.muted = true
  v.preload = 'auto'
  v.src = url
  await new Promise<void>((res, rej) => {
    v.onloadedmetadata = () => res()
    v.onerror = () => rej(new Error('Could not read the video'))
  })
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas not available')

  const grab = async (t: number) => {
    await seekTo(v, t)
    ctx.drawImage(v, 0, 0, W, H)
    const d = ctx.getImageData(0, 0, W, H).data
    const g = new Float32Array(W * H)
    let sum = 0
    for (let i = 0; i < g.length; i++) {
      const y = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]
      g[i] = y
      sum += y
    }
    return { g, luma: sum / g.length }
  }
  const diff = (a: Float32Array, b: Float32Array) => {
    let s = 0
    for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i])
    return s / a.length
  }

  const step = duration < 60 ? 0.5 : 1
  const span = Math.min(60, duration * 0.4)
  let done = 0
  const total = Math.ceil((span / step) * 2) + 2

  // Forward from the start: first moment that is not black and starts to change.
  let visStart = 0
  {
    let prev = await grab(0)
    let found = false
    for (let t = step; t <= span; t += step) {
      abort()
      onProgress?.(Math.min(0.45, (done++ / total) * 1), 'Checking the start…')
      const cur = await grab(t)
      if (prev.luma >= BLACK && diff(prev.g, cur.g) >= STILL) {
        visStart = t - step
        found = true
        break
      }
      prev = cur
    }
    if (!found) visStart = 0 // nothing found in the window: leave the start alone
  }

  // Backward from the end: last moment that is not black and was still changing.
  let visEnd = duration
  {
    let next = await grab(duration - 0.1)
    let found = false
    for (let t = duration - 0.1 - step; t >= duration - span; t -= step) {
      abort()
      onProgress?.(Math.min(0.9, 0.45 + (done++ / total) * 1), 'Checking the end…')
      const cur = await grab(t)
      if (next.luma >= BLACK && diff(cur.g, next.g) >= STILL) {
        visEnd = Math.min(duration, t + step * 2)
        found = true
        break
      }
      next = cur
    }
    if (!found) visEnd = duration
  }

  v.removeAttribute('src')
  v.load()

  // Sound (small files only)
  let aStart: number | null = null
  let aEnd: number | null = null
  let usedAudio = false
  if (file.size <= AUDIO_LIMIT) {
    try {
      abort()
      onProgress?.(0.92, 'Listening to the sound…')
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      const ac = new Ctx()
      const buf = await ac.decodeAudioData(await file.arrayBuffer())
      void ac.close()
      const data = buf.getChannelData(0)
      const win = Math.floor(buf.sampleRate * 0.25)
      const loud: boolean[] = []
      for (let i = 0; i + win <= data.length; i += win) {
        let s = 0
        for (let j = i; j < i + win; j += 8) s += data[j] * data[j]
        loud.push(Math.sqrt(s / (win / 8)) > SILENCE)
      }
      const first = loud.findIndex((x, i) => x && loud[i + 1])
      const last = loud.length - 1 - [...loud].reverse().findIndex((x, i, arr) => x && arr[i + 1])
      if (first >= 0 && last > first) {
        aStart = first * 0.25
        aEnd = (last + 1) * 0.25
        usedAudio = true
      }
    } catch {
      /* no sound track or it cannot be decoded: the picture is enough */
    }
  }

  // Never cut something that still has sound.
  let start = aStart != null ? Math.min(visStart, aStart) : visStart
  let end = aEnd != null ? Math.max(visEnd, aEnd) : visEnd
  start = Math.max(0, start - MARGIN)
  end = Math.min(duration, end + MARGIN)
  const cutStart = start >= MIN_CUT
  const cutEnd = duration - end >= MIN_CUT
  return {
    start: cutStart ? Math.round(start * 10) / 10 : 0,
    end: cutEnd ? Math.round(end * 10) / 10 : duration,
    cutStart,
    cutEnd,
    usedAudio,
  }
}
