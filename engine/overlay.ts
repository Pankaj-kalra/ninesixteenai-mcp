import { canvasFont, ensureFonts } from './fonts'
import type { LayoutPlan } from './layout'
import type { LogoSettings, Settings, Sticker, TextLayer } from './types'

/** Emojis are drawn with the device's own emoji font (Apple, Microsoft, Google). */
export const EMOJI_FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji","Segoe UI Symbol",sans-serif'

/** True when a sticker shows only for part of the video. */
export const stickerTimed = (st: Sticker) => st.from != null || st.to != null

/** Whether a sticker is on screen for this part (and, for timed stickers, at this time of the video). */
export function stickerShows(st: Sticker, part: PartRef, time?: number): boolean {
  if (st.part != null && st.part !== part.index) return false
  if (!stickerTimed(st)) return true
  if (time == null) return false
  return time >= (st.from ?? -Infinity) && time < (st.to ?? Infinity)
}

/** Clickable area of a text layer or the logo, in canvas pixels (used for dragging on the preview). */
export interface Hit {
  id: string // layer id or 'logo'
  x: number
  y: number
  w: number
  h: number
}

export interface PartRef {
  index: number
  total: number
}

/** The text a layer shows for a given part ('' = nothing to draw). */
export function layerText(layer: TextLayer, part: PartRef): string {
  if (!layer.enabled) return ''
  let t: string
  if (layer.kind === 'partLabel') {
    if (part.total <= 1) return ''
    t = layer.text.replace(/\{n\}/g, String(part.index)).replace(/\{total\}/g, String(part.total))
  } else {
    t = layer.perPart ? layer.partTexts[part.index - 1]?.trim() || layer.text : layer.text
  }
  t = t.trim()
  return layer.style.uppercase ? t.toUpperCase() : t
}

/**
 * Draws divider line, text layers and logo. Used for the live preview and for the transparent PNG
 * that ffmpeg puts on top of each part, so the preview matches the download exactly.
 */
export function drawOverlay(
  ctx: CanvasRenderingContext2D,
  plan: LayoutPlan,
  s: Settings,
  k: number,
  part: PartRef,
  logo: HTMLImageElement | null,
  /** Time of the source video (preview). Without it only stickers shown the whole time are drawn. */
  time?: number,
): Hit[] {
  const W = plan.W * k
  const H = plan.H * k
  const hits: Hit[] = []
  ctx.save()

  if (plan.dividerY != null) {
    const t = Math.max(1, (s.splitDividerWidth * W) / 1080)
    ctx.fillStyle = s.splitDividerColor
    ctx.fillRect(0, plan.dividerY * k - t / 2, W, t)
  }

  if (logo && logo.naturalWidth > 0 && s.logo.dataUrl) hits.push(drawLogo(ctx, logo, s.logo, W, H))

  for (const layer of s.layers) {
    const text = layerText(layer, part)
    if (!text) continue
    const hit = drawTextLayer(ctx, layer, text, W, H)
    if (hit) hits.push(hit)
  }

  for (const st of s.stickers ?? []) if (stickerShows(st, part, time)) hits.push(drawSticker(ctx, st, W, H))

  ctx.restore()
  return hits
}

/** Draws one emoji sticker (size, rotation, opacity, soft shadow) and returns its clickable area. */
export function drawSticker(ctx: CanvasRenderingContext2D, st: Sticker, W: number, H: number): Hit {
  const size = (W * st.size) / 100
  const half = size * 0.6
  const cx = clamp(st.x * W, half, W - half)
  const cy = clamp(st.y * H, half, H - half)
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((st.rotation * Math.PI) / 180)
  ctx.globalAlpha = Math.max(0.05, Math.min(1, st.opacity))
  ctx.font = `${size}px ${EMOJI_FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  if (st.shadow) {
    ctx.shadowColor = 'rgba(0,0,0,0.45)'
    ctx.shadowBlur = size * 0.15
    ctx.shadowOffsetY = size * 0.06
  }
  ctx.fillText(st.emoji, 0, size * 0.04)
  ctx.restore()
  return { id: 'st:' + st.id, x: cx - half, y: cy - half, w: half * 2, h: half * 2 }
}

function drawTextLayer(ctx: CanvasRenderingContext2D, layer: TextLayer, text: string, W: number, H: number): Hit | null {
  const st = layer.style
  const size = (W * st.size) / 100
  ctx.save()
  ctx.font = canvasFont(st.font, st.weight, st.italic, size)
  const spacing = (size * st.letterSpacing) / 100
  const c = ctx as CanvasRenderingContext2D & { letterSpacing?: string }
  if ('letterSpacing' in c) c.letterSpacing = `${spacing}px`

  const maxW = (W * st.maxWidth) / 100
  const lines = wrap(ctx, text, maxW)
  if (!lines.length) {
    ctx.restore()
    return null
  }
  const widths = lines.map((l) => ctx.measureText(l).width)
  const blockW = Math.max(...widths)
  const lineH = size * st.lineHeight
  const pad = st.box ? (size * st.boxPadding) / 100 : 0
  const padY = pad * 0.6
  const outerW = blockW + pad * 2
  const outerH = lines.length * lineH + padY * 2

  // Position: (x, y) is the center of the block; keep it inside the frame.
  const cx = clamp(layer.x * W, outerW / 2, W - outerW / 2)
  const cy = clamp(layer.y * H, outerH / 2, H - outerH / 2)
  const left = cx - outerW / 2
  const top = cy - outerH / 2

  if (st.box) {
    ctx.globalAlpha = st.boxOpacity
    ctx.fillStyle = st.boxColor
    roundRect(ctx, left, top, outerW, outerH, Math.min((size * st.boxRadius) / 100, outerH / 2))
    ctx.fill()
    ctx.globalAlpha = 1
  }

  ctx.textBaseline = 'middle'
  ctx.textAlign = st.align
  const textX = st.align === 'left' ? left + pad : st.align === 'right' ? left + pad + blockW : cx
  const setShadow = (on: boolean) => {
    if (on && st.shadow) {
      ctx.shadowColor = st.shadowColor
      ctx.shadowBlur = (size * st.shadowBlur) / 100
      const off = (size * st.shadowOffset) / 100
      ctx.shadowOffsetX = off * 0.6
      ctx.shadowOffsetY = off
    } else {
      ctx.shadowColor = 'transparent'
      ctx.shadowBlur = 0
      ctx.shadowOffsetX = 0
      ctx.shadowOffsetY = 0
    }
  }

  lines.forEach((line, i) => {
    const y = top + padY + lineH * (i + 0.5)
    if (st.outline && st.outlineWidth > 0) {
      setShadow(true)
      ctx.lineWidth = (size * st.outlineWidth) / 100
      ctx.lineJoin = 'round'
      ctx.miterLimit = 2
      ctx.strokeStyle = st.outlineColor
      ctx.strokeText(line, textX, y)
      setShadow(false)
    } else {
      setShadow(true)
    }
    ctx.fillStyle = st.color
    ctx.fillText(line, textX, y)
    setShadow(false)
  })

  ctx.restore()
  return { id: layer.id, x: left, y: top, w: outerW, h: outerH }
}

function drawLogo(ctx: CanvasRenderingContext2D, img: HTMLImageElement, lg: LogoSettings, W: number, H: number): Hit {
  const lw = (W * lg.size) / 100
  let sx = 0
  let sy = 0
  let sw = img.naturalWidth
  let sh = img.naturalHeight
  let lh = (lw * sh) / sw
  if (lg.shape === 'circle') {
    const m = Math.min(sw, sh)
    sx = (sw - m) / 2
    sy = (sh - m) / 2
    sw = sh = m
    lh = lw
  }
  const cx = clamp(lg.x * W, lw / 2, W - lw / 2)
  const cy = clamp(lg.y * H, lh / 2, H - lh / 2)
  const x = cx - lw / 2
  const y = cy - lh / 2

  const path = () => {
    ctx.beginPath()
    if (lg.shape === 'circle') ctx.arc(cx, cy, lw / 2, 0, Math.PI * 2)
    else if (lg.shape === 'rounded') roundRect(ctx, x, y, lw, lh, Math.min(lw, lh) * 0.18)
    else ctx.rect(x, y, lw, lh)
  }

  ctx.save()
  ctx.globalAlpha = lg.opacity
  if (lg.shadow) {
    ctx.save()
    ctx.shadowColor = 'rgba(0,0,0,0.6)'
    ctx.shadowBlur = lw * 0.08
    ctx.shadowOffsetY = lw * 0.03
    path()
    ctx.fillStyle = lg.shape === 'original' ? 'rgba(0,0,0,0)' : '#000'
    if (lg.shape !== 'original') ctx.fill()
    ctx.restore()
  }
  ctx.save()
  if (lg.shape !== 'original') {
    path()
    ctx.clip()
  } else if (lg.shadow) {
    ctx.shadowColor = 'rgba(0,0,0,0.6)'
    ctx.shadowBlur = lw * 0.08
    ctx.shadowOffsetY = lw * 0.03
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, lw, lh)
  ctx.restore()
  if (lg.border) {
    path()
    ctx.lineWidth = Math.max(1, lw * 0.035)
    ctx.strokeStyle = lg.borderColor
    ctx.stroke()
  }
  ctx.restore()
  return { id: 'logo', x, y, w: lw, h: lh }
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = []
  for (const para of text.split(/\r?\n/)) {
    const words = para.split(/\s+/).filter(Boolean)
    let line = ''
    for (const w of words) {
      const test = line ? `${line} ${w}` : w
      if (ctx.measureText(test).width > maxW && line) {
        out.push(line)
        line = w
      } else line = test
    }
    if (line) out.push(line)
  }
  return out.slice(0, 8)
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function clamp(v: number, lo: number, hi: number) {
  return hi < lo ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v))
}

/** Loads every font the layers use (call before drawing for export). */
export function ensureLayerFonts(s: Settings, total: number): Promise<void> {
  const specs = s.layers.flatMap((l) =>
    Array.from({ length: Math.max(1, total) }, (_, i) => ({
      font: l.style.font,
      weight: l.style.weight,
      italic: l.style.italic,
      text: layerText(l, { index: i + 1, total }),
    })),
  )
  return ensureFonts(specs)
}

/** Full-size transparent PNG with the overlay for one part. */
export async function renderOverlayPng(
  plan: LayoutPlan,
  s: Settings,
  part: PartRef,
  logo: HTMLImageElement | null,
  /** Timed stickers: each gets its own frame-sized slot below the overlay (ffmpeg crops and shows it on time). */
  timed: Sticker[] = [],
): Promise<Uint8Array> {
  const canvas = document.createElement('canvas')
  canvas.width = plan.W
  canvas.height = plan.H * (1 + timed.length)
  const ctx = canvas.getContext('2d')!
  drawOverlay(ctx, plan, s, 1, part, logo)
  timed.forEach((st, i) => {
    ctx.save()
    ctx.translate(0, plan.H * (i + 1))
    drawSticker(ctx, st, plan.W, plan.H)
    ctx.restore()
  })
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('PNG failed'))), 'image/png'))
  return new Uint8Array(await blob.arrayBuffer())
}

