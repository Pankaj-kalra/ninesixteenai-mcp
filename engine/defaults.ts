import type { AspectId, LogoSettings, Settings, TextLayer, TextStyle, Sticker } from './types'

export const baseStyle: TextStyle = {
  font: 'montserrat',
  weight: 900,
  italic: false,
  size: 7,
  color: '#ffffff',
  uppercase: false,
  align: 'center',
  lineHeight: 1.15,
  letterSpacing: 0,
  maxWidth: 88,
  outline: false,
  outlineColor: '#000000',
  outlineWidth: 12,
  shadow: true,
  shadowColor: '#000000',
  shadowBlur: 25,
  shadowOffset: 6,
  box: false,
  boxColor: '#000000',
  boxOpacity: 0.6,
  boxRadius: 30,
  boxPadding: 35,
}

export const STYLE_PRESETS: Array<{ name: string; style: Partial<TextStyle> }> = [
  { name: 'YouTube Bold', style: { font: 'anton', weight: 400, size: 8.5, uppercase: true, color: '#ffffff', outline: true, outlineColor: '#000000', outlineWidth: 14, shadow: false, box: false } },
  { name: 'Kids Bubble', style: { font: 'luckiest-guy', weight: 400, size: 8, color: '#ffd60a', outline: true, outlineColor: '#1d3fbf', outlineWidth: 16, shadow: true, shadowColor: '#000000', shadowBlur: 0, shadowOffset: 8, box: false } },
  { name: 'Clean White', style: { font: 'poppins', weight: 700, size: 6, color: '#ffffff', uppercase: false, outline: false, shadow: true, shadowColor: '#000000', shadowBlur: 30, shadowOffset: 4, box: false } },
  { name: 'Subtitle', style: { font: 'inter', weight: 700, size: 5, color: '#ffffff', uppercase: false, outline: false, shadow: false, box: true, boxColor: '#000000', boxOpacity: 0.65, boxRadius: 25, boxPadding: 35 } },
  { name: 'Meme', style: { font: 'anton', weight: 400, size: 9.5, uppercase: true, color: '#ffffff', outline: true, outlineColor: '#000000', outlineWidth: 18, shadow: false, box: false } },
  { name: 'Neon', style: { font: 'bebas-neue', weight: 400, size: 10, uppercase: true, color: '#5ef2ff', outline: false, shadow: true, shadowColor: '#00d5ff', shadowBlur: 60, shadowOffset: 0, box: false } },
  { name: 'Handwritten', style: { font: 'pacifico', weight: 400, size: 7, uppercase: false, color: '#ffffff', outline: false, shadow: true, shadowColor: '#000000', shadowBlur: 25, shadowOffset: 5, box: false } },
  { name: 'Red Box', style: { font: 'montserrat', weight: 900, size: 6, uppercase: true, color: '#ffffff', outline: false, shadow: false, box: true, boxColor: '#e11d48', boxOpacity: 1, boxRadius: 20, boxPadding: 40 } },
  { name: 'Yellow Box', style: { font: 'archivo-black', weight: 400, size: 6, uppercase: false, color: '#111111', outline: false, shadow: false, box: true, boxColor: '#facc15', boxOpacity: 1, boxRadius: 35, boxPadding: 40 } },
]

let idCounter = 0
const newId = () => `l${Date.now().toString(36)}${(idCounter++).toString(36)}`

export function newTextLayer(y = 0.12): TextLayer {
  return {
    id: newId(),
    kind: 'text',
    enabled: true,
    text: '',
    perPart: false,
    partTexts: [],
    x: 0.5,
    y,
    style: { ...baseStyle, ...STYLE_PRESETS[0].style },
  }
}

export function newPartLabel(): TextLayer {
  return {
    id: newId(),
    kind: 'partLabel',
    enabled: true,
    text: 'Part {n}/{total}',
    perPart: false,
    partTexts: [],
    x: 0.5,
    y: 0.22,
    style: { ...baseStyle, ...STYLE_PRESETS[3].style, size: 4.5 },
  }
}

/** A new emoji sticker; each new one lands a little away from the last so they do not stack. */
export function newSticker(emoji: string, n = 0): Sticker {
  return { id: newId(), emoji, x: 0.5 + ((n % 3) - 1) * 0.2, y: 0.42 + (Math.floor(n / 3) % 3) * 0.12, size: 16, rotation: 0, opacity: 1, shadow: true, from: null, to: null, part: null }
}

export const PART_LABEL_TEMPLATES = ['Part {n}/{total}', 'Part {n}', '{n} of {total}', 'Episode {n}', '#{n}']

export const defaultLogo: LogoSettings = {
  dataUrl: null,
  x: 0.86,
  y: 0.07,
  size: 16,
  opacity: 0.95,
  shape: 'original',
  border: false,
  borderColor: '#ffffff',
  shadow: false,
}

export const defaultSettings: Settings = {
  aspect: '9:16',
  resolution: 1080,
  quality: 'balanced',

  layout: 'crop',
  layoutCuts: [],
  layoutSegs: [],
  layoutFrames: [],
  blurStrength: 6,
  bgDim: 0.15,
  bgColor: '#111827',
  fitPosition: 'center',
  fitZoom: 1,
  aiFraming: 'medium',
  crop: { cx: 0.5, cy: 0.5, zoom: 1 },
  splitTop: { cx: 0.25, cy: 0.5, zoom: 1 },
  splitBottom: { cx: 0.75, cy: 0.5, zoom: 1 },
  splitRatio: 0.5,
  splitDivider: true,
  splitDividerColor: '#ffffff',
  splitDividerWidth: 8,

  splitMode: 'fixed',
  partSeconds: 60,
  partsCount: 3,
  ranges: '',
  trimStart: 0,
  trimEnd: null,
  minLastPart: 10,
  lastPartRule: 'merge',

  layers: [],
  stickers: [],
  logo: defaultLogo,

  mute: false,
  volume: 1,
  videoFade: false,
  audioFade: false,
  fadeSeconds: 0.5,

  musicMode: 'mix',
  musicVolume: 0.3,
  musicStart: 0,
  musicAcross: 'same',
  musicLoop: true,
  voiceVolume: 1,
  duck: false,
  duckStrength: 0.6,
}

/** Output width/height in pixels (always even numbers). */
export function outputSize(aspect: AspectId, resolution: number): { W: number; H: number } {
  const W = resolution
  const ratio = aspect === '9:16' ? 16 / 9 : aspect === '4:5' ? 5 / 4 : 1
  const H = Math.round((W * ratio) / 2) * 2
  return { W, H }
}

export const PART_PRESETS = [15, 30, 60, 90, 120, 180]

const STORAGE_KEY = 'ns.settings.v2'

/** Settings that belong to one video: not brought back after a reload. */
const PER_VIDEO_KEYS: Array<keyof Settings> = [
  'layout', 'layoutCuts', 'layoutSegs', 'layoutFrames',
  'crop', 'splitTop', 'splitBottom', 'splitRatio', 'splitDivider', 'splitDividerColor', 'splitDividerWidth',
  'fitPosition', 'fitZoom', 'aiFraming', 'blurStrength', 'bgDim', 'bgColor',
]

export function loadSavedSettings(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return defaultSettings
    const saved = JSON.parse(raw) as Partial<Settings>
    // Framing belongs to the video that was open (gone after a reload): layout, boxes, crop
    // position / zoom and the fill options start fresh. Logo, text, output, sound stay.
    for (const k of PER_VIDEO_KEYS) delete saved[k]
    const layers = (saved.layers ?? []).map((l) => ({ ...l, style: { ...baseStyle, ...l.style }, partTexts: [] }))
    // Trim and ranges are per-video, so they are not restored.
    return {
      ...defaultSettings,
      ...saved,
      layers,
      stickers: saved.stickers ?? [],
      logo: { ...defaultLogo, ...saved.logo },
      trimStart: 0,
      trimEnd: null,
      ranges: '',
      layoutCuts: [],
      layoutSegs: [],
      layoutFrames: [],
    }
  } catch {
    return defaultSettings
  }
}

export function saveSettings(s: Settings): void {
  try {
    const { trimStart: _ts, trimEnd: _te, ranges: _r, ...rest } = s
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rest))
  } catch {
    // Storage full (big logo) or unavailable: try again without the logo image.
    try {
      const { trimStart: _ts, trimEnd: _te, ranges: _r, ...rest } = s
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...rest, logo: { ...s.logo, dataUrl: null } }))
    } catch {
      /* ignore */
    }
  }
}

/** A clean copy of the default settings (nothing shared with earlier state). */
export function freshSettings(): Settings {
  return structuredClone(defaultSettings)
}

/** Forget everything this tool saved in the browser (settings, logo, etc.). */
export function clearSavedData(): void {
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith('ns.'))
      .forEach((k) => localStorage.removeItem(k))
  } catch {
    /* ignore */
  }
}
