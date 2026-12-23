import type { PanelPath } from './ai/track'
import type { Region, Settings } from './types'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** One piece of the source video placed somewhere on the output frame. */
export interface Panel {
  src: Rect // in source pixels
  dst: Rect // in output pixels
  /** When AI follows the action: where the crop window moves over time (export only). */
  path?: PanelPath
}

export interface LayoutPlan {
  W: number
  H: number
  background: 'blur' | 'color' | 'none'
  bgColor: string
  panels: Panel[]
  /** For split screen: y position of the line between panels. */
  dividerY: number | null
  /** Source video size. */
  srcW: number
  srcH: number
}

/** An even size (at least 2 px: video sizes must be even and never empty). */
const even = (v: number) => Math.max(2, Math.round(v / 2) * 2)
/** An even position from 0 up to max (positions may be 0: the left / top edge). */
const evenPos = (v: number, max: number) => Math.max(0, Math.min(Math.floor(max / 2) * 2, Math.round(v / 2) * 2))

/** The crop window in the source for a region, locked to the target aspect (w/h). */
export function regionRect(r: Region, aspect: number, sw: number, sh: number): Rect {
  let w: number
  let h: number
  if (sw / sh > aspect) {
    h = sh
    w = sh * aspect
  } else {
    w = sw
    h = sw / aspect
  }
  const zoom = Math.max(1, r.zoom)
  w = Math.min(sw, even(w / zoom))
  h = Math.min(sh, even(h / zoom))
  const x = evenPos(r.cx * sw - w / 2, sw - w)
  const y = evenPos(r.cy * sh - h / 2, sh - h)
  return { x, y, w, h }
}

export function buildPlan(s: Settings, sw: number, sh: number, W: number, H: number): LayoutPlan {
  return { ...buildPanels(s, sw, sh, W, H), srcW: sw, srcH: sh }
}

function buildPanels(s: Settings, sw: number, sh: number, W: number, H: number): Omit<LayoutPlan, 'srcW' | 'srcH'> {
  if (s.layout === 'crop') {
    const src = regionRect(s.crop, W / H, sw, sh)
    return { W, H, background: 'none', bgColor: '#000000', panels: [{ src, dst: { x: 0, y: 0, w: W, h: H } }], dividerY: null }
  }

  if (s.layout === 'split') {
    const topH = even(H * s.splitRatio)
    const botH = H - topH
    const top = regionRect(s.splitTop, W / topH, sw, sh)
    const bottom = regionRect(s.splitBottom, W / botH, sw, sh)
    return {
      W,
      H,
      background: 'none',
      bgColor: '#000000',
      panels: [
        { src: top, dst: { x: 0, y: 0, w: W, h: topH } },
        { src: bottom, dst: { x: 0, y: topH, w: W, h: botH } },
      ],
      dividerY: s.splitDivider ? topH : null,
    }
  }

  // Fit modes (fit / blur / color): whole video scaled to fit, optional zoom crops the sides.
  const scale = Math.min(W / sw, H / sh) * Math.max(1, s.fitZoom)
  const dw = even(Math.min(sw * scale, W))
  const dh = even(Math.min(sh * scale, H))
  const srcW = even(Math.min(sw, dw / scale))
  const srcH = even(Math.min(sh, dh / scale))
  const src = { x: evenPos((sw - srcW) / 2, sw - srcW), y: evenPos((sh - srcH) / 2, sh - srcH), w: srcW, h: srcH }
  const free = H - dh
  const frac = s.fitPosition === 'top' ? 0.12 : s.fitPosition === 'bottom' ? 0.88 : 0.5
  const dst = { x: evenPos((W - dw) / 2, W - dw), y: evenPos(free * frac, free), w: dw, h: dh }
  return {
    W,
    H,
    background: s.layout === 'blur' ? 'blur' : 'color',
    bgColor: s.layout === 'fit' ? '#000000' : s.bgColor,
    panels: [{ src, dst }],
    dividerY: null,
  }
}

/** Box-blur radius used by ffmpeg on the 1/8-size background. */
export function blurRadius(strength: number): number {
  return Math.max(1, Math.round(strength * 2))
}

/** Draws one frame of the layout (without text/logo overlay) onto a canvas. */
export function drawLayout(
  ctx: CanvasRenderingContext2D,
  video: CanvasImageSource,
  sw: number,
  sh: number,
  plan: LayoutPlan,
  s: Settings,
  k: number, // canvas pixels per output pixel
) {
  const cw = plan.W * k
  const ch = plan.H * k
  ctx.save()
  ctx.clearRect(0, 0, cw, ch)
  if (plan.background === 'blur') {
    const cover = Math.max(cw / sw, ch / sh)
    const bw = sw * cover
    const bh = sh * cover
    const px = blurRadius(s.blurStrength) * 8 * k * 0.5
    ctx.filter = `blur(${px}px) brightness(${1 - s.bgDim})`
    ctx.drawImage(video, (cw - bw) / 2, (ch - bh) / 2, bw, bh)
    ctx.filter = 'none'
  } else if (plan.background === 'color') {
    ctx.fillStyle = plan.bgColor
    ctx.fillRect(0, 0, cw, ch)
  }
  for (const p of plan.panels) {
    ctx.drawImage(video, p.src.x, p.src.y, p.src.w, p.src.h, p.dst.x * k, p.dst.y * k, p.dst.w * k, p.dst.h * k)
  }
  ctx.restore()
}
