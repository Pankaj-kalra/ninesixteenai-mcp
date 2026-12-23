// Native ffmpeg: finding it, reading media info, and running the commands the page asks for.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const works = (p) => {
  const r = spawnSync(p, ['-hide_banner', '-encoders'], { encoding: 'utf8', windowsHide: true })
  return r.status === 0 && /libx264/.test(r.stdout)
}
/** npm 12 no longer lets a package download files while it installs, so ffmpeg-static's download runs here, once. */
const download = (script) =>
  new Promise((resolve) => {
    console.error('[ninesixteen] Downloading ffmpeg (only the first time)…')
    const p = spawn(process.execPath, [script], { cwd: path.dirname(script), windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'] })
    p.on('error', () => resolve(false))
    p.on('close', (code) => resolve(code === 0))
  })

let found = null
async function find() {
  if (process.env.FFMPEG_PATH) {
    if (works(process.env.FFMPEG_PATH)) return process.env.FFMPEG_PATH
    throw new Error('FFMPEG_PATH does not point to a working ffmpeg with the x264 encoder.')
  }
  let own = null
  try {
    own = createRequire(import.meta.url).resolve('ffmpeg-static/install.js')
  } catch { /* not installed */ }
  const bin = own && (await import('ffmpeg-static')).default
  if (bin && works(bin)) return bin
  if (works('ffmpeg')) return 'ffmpeg'
  if (own && (await download(own)) && works(bin)) return bin
  throw new Error('ffmpeg was not found and could not be downloaded. Install it from https://ffmpeg.org/download.html, or set FFMPEG_PATH to the program file.')
}
/** FFMPEG_PATH, then the copy that belongs to this package, then the one on this computer, then a download. */
export function ffmpegPath() {
  found ??= find()
  found.catch(() => (found = null))
  return found
}

/** Runs ffmpeg. onLine gets progress lines as they come; the result has every line. */
export async function run(args, { cwd, onLine, signal, onSpawn } = {}) {
  const bin = await ffmpegPath()
  if (signal?.aborted) throw new Error('Cancelled')
  return new Promise((resolve, reject) => {
    const p = spawn(bin, ['-nostdin', ...args], { cwd, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    onSpawn?.(p)
    const log = []
    let rest = ''
    const stop = () => p.kill('SIGKILL')
    signal?.addEventListener('abort', stop, { once: true })
    p.stderr.setEncoding('utf8')
    p.stderr.on('data', (d) => {
      const lines = (rest + d).split(/[\r\n]+/)
      rest = lines.pop()
      for (const l of lines) {
        if (/^\s*(frame|size)=/.test(l)) onLine?.(l)
        else if (log.length < 2000) log.push(l)
      }
    })
    p.on('error', reject)
    p.on('close', (code) => {
      signal?.removeEventListener('abort', stop)
      if (rest) log.push(rest)
      if (signal?.aborted) reject(new Error('Cancelled'))
      else resolve({ code: code ?? 1, log })
    })
  })
}

/** Size, length, frame rate and sound of a media file. */
export async function probe(file) {
  const { log } = await run(['-hide_banner', '-i', file])
  const text = log.join('\n')
  const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text)
  const duration = d ? +d[1] * 3600 + +d[2] * 60 + parseFloat(d[3]) : 0
  const lines = text.split('\n')
  const vi = lines.findIndex((l) => /Stream #0:\d+.*Video:/.test(l) && !/attached pic/.test(l))
  const audio = lines.some((l) => /Stream #0:\d+.*Audio:/.test(l))
  let video = null
  if (vi >= 0) {
    const l = lines[vi]
    const size = /,\s(\d{2,5})x(\d{2,5})[\s,]/.exec(l + ' ')
    let end = lines.findIndex((x, i) => i > vi && /Stream #0:/.test(x))
    if (end < 0) end = lines.length
    const rot = /rotation of (-?\d+(?:\.\d+)?)/.exec(lines.slice(vi, end).join('\n'))
    const turned = rot && Math.abs(Math.round(parseFloat(rot[1]))) % 180 === 90
    if (size) {
      const [w, h] = [+size[1], +size[2]]
      video = {
        width: turned ? h : w,
        height: turned ? w : h,
        fps: parseFloat(/([\d.]+) fps/.exec(l)?.[1] ?? '0'),
        codec: /Video: (\w+)/.exec(l)?.[1] ?? '',
      }
    }
  }
  return { duration, video, audio }
}

const VIRTUAL = /^\/(ov\.png|pieces\.txt|part\d+\.mp4|pc\d+_\d+\.mp4)$/

/**
 * The file and command calls of one page. The website's code works with made-up paths (/ov.png, /input/video.mp4);
 * here they become real files in a temporary folder, and /input/... the user's own files. Anything else is refused.
 */
export function workspace({ dir, inputs, signal, onLine, onSpawn, onFinished }) {
  const real = (p) => {
    if (VIRTUAL.test(p)) return path.join(dir, p.slice(1))
    if (p.startsWith('/input/') && inputs[p.slice(7)]) return inputs[p.slice(7)]
    throw new Error(`Unexpected path ${p}`)
  }
  return async (req) => {
    if (req.op === 'exec') {
      const args = []
      for (let i = 0; i < req.args.length; i++) {
        const a = req.args[i]
        // Thread limits are only for the browser version of ffmpeg; the native one picks the best itself.
        if (a === '-threads' || a === '-filter_complex_threads' || a === '-x264-params') i++
        else args.push(/^\/(input\/|ov\.png|pieces|part\d|pc\d)/.test(a) ? real(a) : a)
      }
      return run(args, { cwd: dir, signal, onLine, onSpawn })
    }
    if (req.op === 'write') {
      let data = Buffer.from(req.b64, 'base64')
      if (req.path === '/pieces.txt') data = data.toString('utf8').replace(/file '\//g, "file '")
      await fs.promises.writeFile(real(req.path), data)
      return true
    }
    if (req.op === 'finished') {
      await onFinished(real(req.path), Number(/part(\d+)/.exec(req.path)?.[1] ?? 0))
      return true
    }
    if (req.op === 'delete') {
      await fs.promises.rm(real(req.path), { force: true })
      return true
    }
    throw new Error('Unknown request')
  }
}
