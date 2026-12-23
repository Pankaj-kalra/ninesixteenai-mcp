/**
 * Bundled fonts. All are open-license (SIL OFL / Apache) from Fontsource, self-hosted with the site,
 * so they are free to use commercially and work with the cross-origin isolation headers.
 * Font files only download when a font is actually used.
 */
export interface FontDef {
  id: string
  family: string
  group: 'Bold & Impact' | 'Fun & Kids' | 'Clean' | 'Handwritten' | 'Elegant' | 'Hindi'
  weights: number[]
  italic: boolean
}

export const FONTS: FontDef[] = [
  { id: 'anton', family: 'Anton', group: 'Bold & Impact', weights: [400], italic: false },
  { id: 'bebas-neue', family: 'Bebas Neue', group: 'Bold & Impact', weights: [400], italic: false },
  { id: 'oswald', family: 'Oswald', group: 'Bold & Impact', weights: [400, 700], italic: false },
  { id: 'archivo-black', family: 'Archivo Black', group: 'Bold & Impact', weights: [400], italic: false },
  { id: 'montserrat', family: 'Montserrat', group: 'Bold & Impact', weights: [400, 700, 900], italic: true },
  { id: 'bungee', family: 'Bungee', group: 'Bold & Impact', weights: [400], italic: false },
  { id: 'righteous', family: 'Righteous', group: 'Bold & Impact', weights: [400], italic: false },

  { id: 'luckiest-guy', family: 'Luckiest Guy', group: 'Fun & Kids', weights: [400], italic: false },
  { id: 'bangers', family: 'Bangers', group: 'Fun & Kids', weights: [400], italic: false },
  { id: 'lilita-one', family: 'Lilita One', group: 'Fun & Kids', weights: [400], italic: false },
  { id: 'chewy', family: 'Chewy', group: 'Fun & Kids', weights: [400], italic: false },
  { id: 'bubblegum-sans', family: 'Bubblegum Sans', group: 'Fun & Kids', weights: [400], italic: false },
  { id: 'fredoka', family: 'Fredoka', group: 'Fun & Kids', weights: [400, 700], italic: false },
  { id: 'baloo-2', family: 'Baloo 2', group: 'Fun & Kids', weights: [400, 700, 800], italic: false },

  { id: 'poppins', family: 'Poppins', group: 'Clean', weights: [400, 700, 900], italic: true },
  { id: 'inter', family: 'Inter', group: 'Clean', weights: [400, 700, 900], italic: true },
  { id: 'roboto', family: 'Roboto', group: 'Clean', weights: [400, 700, 900], italic: true },
  { id: 'nunito', family: 'Nunito', group: 'Clean', weights: [400, 700, 900], italic: true },

  { id: 'pacifico', family: 'Pacifico', group: 'Handwritten', weights: [400], italic: false },
  { id: 'permanent-marker', family: 'Permanent Marker', group: 'Handwritten', weights: [400], italic: false },
  { id: 'caveat', family: 'Caveat', group: 'Handwritten', weights: [400, 700], italic: false },

  { id: 'playfair-display', family: 'Playfair Display', group: 'Elegant', weights: [400, 700, 900], italic: true },
  { id: 'merriweather', family: 'Merriweather', group: 'Elegant', weights: [400, 700, 900], italic: true },

  { id: 'noto-sans-devanagari', family: 'Noto Sans Devanagari', group: 'Hindi', weights: [400, 700, 900], italic: false },
]

export const FONT_GROUPS = ['Bold & Impact', 'Fun & Kids', 'Clean', 'Handwritten', 'Elegant', 'Hindi'] as const

export const WEIGHT_NAMES: Record<number, string> = { 400: 'Regular', 700: 'Bold', 800: 'Extra bold', 900: 'Black' }

export function fontById(id: string): FontDef {
  return FONTS.find((f) => f.id === id) ?? FONTS[0]
}

/** Closest weight the font actually has. */
export function pickWeight(f: FontDef, wanted: number): number {
  return f.weights.reduce((a, b) => (Math.abs(b - wanted) < Math.abs(a - wanted) ? b : a), f.weights[0])
}

/** CSS font shorthand for canvas. Always falls back to a system font. */
export function canvasFont(fontId: string, weight: number, italic: boolean, sizePx: number): string {
  const f = fontById(fontId)
  const w = pickWeight(f, weight)
  const style = italic ? 'italic ' : ''
  return `${style}${w} ${Math.max(1, sizePx).toFixed(1)}px "${f.family}", "Segoe UI", system-ui, sans-serif`
}

/** Makes sure the fonts are downloaded before drawing (canvas does not wait for fonts by itself). */
export async function ensureFonts(specs: Array<{ font: string; weight: number; italic: boolean; text: string }>): Promise<void> {
  await Promise.all(
    specs.map((s) => document.fonts.load(canvasFont(s.font, s.weight, s.italic, 40), s.text || 'Aa').catch(() => [])),
  )
}
