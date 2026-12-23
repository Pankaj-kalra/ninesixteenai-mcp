// What the tools do: info, pictures, AI look, preview and making the Shorts.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mediaUrl, withPage } from './browser.js'
import { probe, run, workspace } from './ffmpeg.js'

const r2 = (v) => Math.round(v * 100) / 100

/** A real file on this computer, from what a person or an AI typed. */
export function localFile(input, what) {
  let p = String(input).trim().replace(/^"(.*)"$/, '$1')
  if (p.startsWith('file://')) p = fileURLToPath(p)
  if (/^[a-z][a-z0-9+.-]+:\/\//i.test(p)) throw new Error(`${what}: only files on this computer can be used, not web addresses.`)
  if (p === '~' || /^~[\\/]/.test(p)) p = path.join(os.homedir(), p.slice(1))
  if (!path.isAbsolute(p)) throw new Error(`${what}: give the full path, for example C:\\Videos\\match.mp4 or /Users/me/match.mp4.`)
  if (!fs.statSync(p, { throwIfNoEntry: false })?.isFile()) throw new Error(`${what}: file not found: ${p}`)
  return p
}

const known = new Map() // path + size + date → info, AI scan and small copy
async function source(input) {
  const file = localFile(input, 'video')
  const st = fs.statSync(file)
  const key = `${file}|${st.size}|${st.mtimeMs}`
  if (!known.has(key)) {
    const info = await probe(file)
    if (!info.video || !(info.duration > 0)) throw new Error(`This file has no video that can be read: ${file}`)
    known.set(key, { file, ...info, scan: null, covered: [], copy: null })
    if (known.size > 20) known.delete(known.keys().next().value)
  }
  return known.get(key)
}

const tempRoot = path.join(os.tmpdir(), `ninesixteenai-mcp-${process.pid}`)
function tempDir() {
  fs.mkdirSync(tempRoot, { recursive: true })
  return fs.mkdtempSync(path.join(tempRoot, 'job-'))
}
export const cleanTemp = () => fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3 })

export async function info(input) {
  const s = await source(input)
  const { width, height, fps, codec } = s.video
  return {
    path: s.file, duration_seconds: r2(s.duration), width, height, fps, codec, has_sound: s.audio,
    orientation: width > height ? 'landscape' : width < height ? 'vertical' : 'square',
  }
}

/** Runs the page with the video on it. */
async function inPage(s, opts, fn) {
  const m = await mediaUrl(s.copy ?? s.file)
  try {
    const src = { url: m.url, name: 'video' + path.extname(s.file).toLowerCase(), width: s.video.width, height: s.video.height, duration: s.duration }
    return await withPage(opts, (page) => fn(page, src))
  } finally {
    m.release()
  }
}

/** The browser can't show every kind of video (iPhone HEVC, ProRes…): then the AI looks at a small copy. */
async function playable(s, { signal, onProgress }) {
  if (s.copy || s.checked) return
  if (!(await inPage(s, { signal }, (page, src) => page.evaluate((u) => window.ns.canPlay(u), src.url)))) {
    onProgress?.({ done: 0, message: 'Making a small copy for the AI…' })
    fs.mkdirSync(tempRoot, { recursive: true })
    const out = path.join(tempRoot, `copy-${crypto.randomUUID()}.mp4`)
    const { code, log } = await run(['-hide_banner', '-i', s.file, '-vf', 'scale=640:-2', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-g', '15', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '64k', '-y', out], { signal })
    if (code) throw new Error('This video could not be read: ' + log.slice(-2).join(' '))
    s.copy = out
  }
  s.checked = true
}

const covers = (list, [a, b]) => list.some(([x, y]) => x <= a + 0.5 && y >= b - 0.5)
async function ensureScan(s, ranges, ctl) {
  const todo = ranges.filter((r) => !covers(s.covered, r))
  if (!todo.length) return s.scan
  await playable(s, ctl)
  s.scan = await inPage(s, ctl, (page, src) => page.evaluate(([a, b, c]) => window.ns.scan(a, b, c), [src, todo, s.scan]))
  s.covered.push(...todo)
  return s.scan
}

export async function analyze(input, { start = 0, end }, ctl) {
  const s = await source(input)
  const to = Math.min(end ?? s.duration, s.duration)
  if (to - start < 0.5) throw new Error(`Choose at least 0.5 seconds inside the video (it is ${r2(s.duration)} s long).`)
  const ranges = [[start, to]]
  const scan = await ensureScan(s, ranges, ctl)
  return inPage(s, { signal: ctl.signal }, async (page, src) => {
    const scenes = await page.evaluate(([a, b]) => window.ns.describe(a, b), [scan, ranges])
    const whole = start === 0 && to >= s.duration - 0.5
    const dead = whole ? await page.evaluate((x) => window.ns.deadEnds(x), src).catch(() => null) : null
    return {
      scenes,
      camera_cuts: scan.cuts.filter((c) => c >= start && c <= to).map(r2),
      ...(dead?.cutStart ? { empty_start: `Nothing happens before ${dead.start} s. Use trim_start: ${dead.start} to skip it.` } : {}),
      ...(dead?.cutEnd ? { empty_end: `Nothing happens after ${dead.end} s. Use trim_end: ${dead.end} to skip it.` } : {}),
    }
  })
}

/** Still pictures of the original video. */
export async function frames(input, times, count) {
  const s = await source(input)
  const at = times?.length ? times : Array.from({ length: count }, (_, i) => ((i + 0.5) * s.duration) / count)
  const bad = at.find((t) => t > s.duration)
  if (bad != null) throw new Error(`${bad} s is after the end of the video (${r2(s.duration)} s).`)
  const dir = tempDir()
  try {
    return await Promise.all(at.map(async (t, i) => {
      const out = path.join(dir, `${i}.jpg`)
      await run(['-hide_banner', '-ss', String(Math.min(t, Math.max(0, s.duration - 0.2))), '-i', s.file, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '5', '-y', out])
      if (!fs.existsSync(out)) throw new Error(`No picture could be read at ${r2(t)} s.`)
      return { time: r2(t), jpeg: fs.readFileSync(out).toString('base64') }
    }))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const IMG = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }
/** Shared by preview and make: scan if needed, then run the website's export. */
async function produce(input, options, previewTimes, onShort, ctl) {
  const s = await source(input)
  const inputs = { ['video' + path.extname(s.file).toLowerCase()]: s.file }
  let logoUrl = null
  if (options.logo) {
    const f = localFile(options.logo.path, 'logo')
    const type = IMG[path.extname(f).toLowerCase()]
    if (!type) throw new Error('logo: use a PNG, JPG or WebP picture.')
    logoUrl = `data:${type};base64,${fs.readFileSync(f).toString('base64')}`
  }
  const audio = async (o, what) => {
    if (!o) return null
    const f = localFile(o.path, what)
    const p = await probe(f)
    if (!p.audio) throw new Error(`${what}: this file has no sound that can be read: ${f}`)
    const ext = (path.extname(f).slice(1).toLowerCase().match(/^[a-z0-9]{2,4}$/) ?? [what === 'music' ? 'mp3' : 'wav'])[0]
    inputs[`ns-${what === 'music' ? 'music' : 'voice'}.${ext}`] = f
    return { name: `ns-music.${ext}`, ext, duration: p.duration, start: o.start ?? 0 }
  }
  const [music, voice] = [await audio(options.music, 'music'), await audio(options.voiceover, 'voiceover')]

  const plan = await inPage(s, { signal: ctl.signal }, (page, src) => page.evaluate(([a, b]) => window.ns.prepare(a, b), [src, options]))
  let ranges = plan.ranges
  // A preview only needs the AI to look at the Shorts it shows.
  let scan = null
  const share = plan.ai && ranges.some((r) => !covers(s.covered, r)) ? 0.4 : 0
  if (plan.ai) scan = await ensureScan(s, ranges, { ...ctl, onProgress: (p) => ctl.onProgress?.({ done: p.done * share, message: p.message }) })

  const dir = tempDir()
  try {
    let page0 = null
    let last = 0
    const ff = workspace({
      dir, inputs, signal: ctl.signal,
      // Progress lines go back to the page, at most 4 a second.
      onLine: (l) => {
        if (Date.now() - last < 250) return
        last = Date.now()
        page0?.evaluate((x) => window.nsLog?.(x), l).catch(() => {})
      },
      onFinished: onShort(dir),
    })
    const result = await inPage(s, { signal: ctl.signal, ff: (req, page) => ((page0 = page), ff(req)), onProgress: (p) => ctl.onProgress?.({ done: share + p.done * (1 - share), message: p.message }) },
      (page, src) => page.evaluate((job) => window.ns.make(job), { src, options, scan, logoUrl, music, voice, previewTimes }))
    return { source: s, ...result }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}

export async function preview(input, options, times, ctl) {
  const s = await source(input)
  let at = times
  if (!at?.length) {
    const { parts } = await inPage(s, {}, (page, src) => page.evaluate(([a, b]) => window.ns.prepare(a, b), [src, options]))
    at = parts.length === 1 ? [0.15, 0.5, 0.85].map((f) => parts[0].start + f * (parts[0].end - parts[0].start)) : parts.slice(0, 4).map((p) => (p.start + p.end) / 2)
  }
  const pictures = []
  const got = await produce(input, options, at, (dir) => async (file) => {
    const out = path.join(dir, `pic${pictures.length}.jpg`)
    await run(['-hide_banner', '-i', file, '-frames:v', '1', '-q:v', '4', '-y', out], { signal: ctl.signal })
    pictures.push({ time: r2(at[pictures.length]), jpeg: fs.readFileSync(out).toString('base64') })
  }, ctl)
  return { pictures, shorts: got.shorts, layout: got.layout, notes: got.notes }
}

export async function make(input, options, outputDir, ctl) {
  const s = await source(input)
  const dirOut = outputDir ? path.resolve(outputDir.replace(/^~(?=[\\/]|$)/, os.homedir())) : path.join(path.dirname(s.file), 'NineSixteenAI')
  if (outputDir && !path.isAbsolute(outputDir) && !outputDir.startsWith('~')) throw new Error('output_folder: give the full path.')
  fs.mkdirSync(dirOut, { recursive: true })
  const base = path.basename(s.file, path.extname(s.file))
  const files = []
  const got = await produce(input, options, null, () => async (file, index) => {
    // Never replaces an existing file: "(2)", "(3)"… is added instead.
    let out
    for (let n = 1; ; n++) {
      out = path.join(dirOut, `${base}_part${String(index).padStart(2, '0')}${n > 1 ? ` (${n})` : ''}.mp4`)
      try {
        await fs.promises.copyFile(file, out, fs.constants.COPYFILE_EXCL)
        break
      } catch (e) {
        if (e.code !== 'EEXIST') throw e
      }
    }
    files.push({ index, file: out })
  }, ctl)
  return { folder: dirOut, shorts: got.shorts.map((p) => ({ ...p, file: files.find((f) => f.index === p.index)?.file })), layout: got.layout, notes: got.notes }
}
