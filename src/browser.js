// The hidden browser: starts Chrome or Edge without a window and gives it the page in dist/ from a small
// server that only this computer can reach. The page may not contact anything else, so no video can leave.
import { chromium } from 'playwright-core'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.tflite': 'application/octet-stream', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska' }
const media = new Map() // id → file path

function serve(req, res) {
  const url = new URL(req.url, 'http://x')
  const p = decodeURIComponent(url.pathname)
  let file
  if (p.startsWith('/media/')) file = media.get(p.split('/')[2])
  else {
    const base = /^\/(mediapipe|models)\//.test(p) ? path.join(root, 'vendor') : path.join(root, 'dist')
    file = path.join(base, p === '/' ? 'index.html' : p)
    if (!file.startsWith(base + path.sep)) file = null
  }
  let st
  try {
    st = file && fs.statSync(file)
  } catch { /* missing */ }
  // Another website open on this computer must not read these files (DNS rebinding).
  if (!st?.isFile() || !/^127\.0\.0\.1:\d+$/.test(req.headers.host ?? '')) return res.writeHead(404).end()
  const head = { 'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' }
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
  let a = 0
  let b = st.size - 1
  if (m && (m[1] || m[2])) {
    a = m[1] ? +m[1] : Math.max(0, st.size - +m[2])
    b = m[1] && m[2] ? Math.min(+m[2], b) : b
    if (a > b) return res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }).end()
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${a}-${b}/${st.size}`, 'Content-Length': b - a + 1 })
  } else res.writeHead(200, { ...head, 'Content-Length': st.size })
  if (req.method === 'HEAD' || !st.size) return res.end()
  const s = fs.createReadStream(file, { start: a, end: b })
  s.on('error', () => res.destroy())
  res.on('close', () => s.destroy())
  s.pipe(res)
}

let origin = null
async function server() {
  if (origin) return origin
  const s = http.createServer(serve)
  await new Promise((ok, no) => s.once('error', no).listen(0, '127.0.0.1', ok))
  s.unref()
  return (origin = `http://127.0.0.1:${s.address().port}`)
}

/** An address the page can read this file from. */
export async function mediaUrl(file) {
  const id = crypto.randomUUID()
  media.set(id, file)
  return { url: `${await server()}/media/${id}`, release: () => media.delete(id) }
}

let browser = null
let idle = null
let open = 0
async function start() {
  const own = process.env.NINESIXTEEN_BROWSER
  const options = own ? [{ executablePath: own }] : [{ channel: 'chrome' }, { channel: 'msedge' }, { channel: 'chromium' }]
  let last
  for (const o of options) {
    try {
      const b = await chromium.launch({ ...o, headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'], handleSIGINT: false, handleSIGTERM: false })
      b.on('disconnected', () => (browser = null))
      return b
    } catch (e) {
      // "not installed" says less than a browser that is there but would not start
      if (!last || /doesn't exist|is not found/.test(String(last.message))) last = e
    }
  }
  throw new Error(`Google Chrome or Microsoft Edge is needed, and could not be started. Install one of them, or set NINESIXTEEN_BROWSER to its program file. (${String(last?.message ?? last).split('\n')[0]})`)
}

/** Opens a fresh page, runs fn(page), closes it. The browser stops after 3 idle minutes. */
export async function withPage({ onProgress, ff, signal }, fn) {
  clearTimeout(idle)
  open++
  let ctx
  const stop = () => void ctx?.close().catch(() => {})
  try {
    const at = await server()
    browser ??= start()
    browser.catch?.(() => (browser = null))
    ctx = await (await browser).newContext({ viewport: { width: 800, height: 600 }, serviceWorkers: 'block' })
    if (signal?.aborted) throw new Error('Cancelled')
    signal?.addEventListener('abort', stop, { once: true })
    await ctx.route('**/*', (r) => (r.request().url().startsWith(at + '/') || /^(blob|data):/.test(r.request().url()) ? r.continue() : r.abort()))
    const page = await ctx.newPage()
    await page.exposeFunction('nsProgress', (p) => onProgress?.(p))
    await page.exposeFunction('nsFF', (req) => {
      if (!ff) throw new Error('No video work expected here')
      return ff(req, page)
    })
    await page.goto(at + '/')
    await page.waitForFunction(() => window.ns)
    return await fn(page)
  } catch (e) {
    if (signal?.aborted) throw new Error('Cancelled')
    // Playwright adds its own prefix and stack: keep the message only.
    throw new Error(String(e?.message ?? e).replace(/^page\.\w+: /, '').replace(/^Error: /, '').split('\n    at ')[0])
  } finally {
    signal?.removeEventListener('abort', stop)
    await ctx?.close().catch(() => {})
    if (--open === 0) {
      idle = setTimeout(closeBrowser, 180_000)
      idle.unref()
    }
  }
}

export async function closeBrowser() {
  const b = browser
  browser = null
  await (await b?.catch?.(() => null) ?? null)?.close().catch(() => {})
}
