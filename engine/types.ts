export type LayoutMode = 'fit' | 'blur' | 'color' | 'crop' | 'split'
export type AspectId = '9:16' | '4:5' | '1:1'
export type SplitMode = 'fixed' | 'parts' | 'ranges' | 'none'
export type LastPartRule = 'merge' | 'drop' | 'keep'
export type Quality = 'high' | 'balanced' | 'fast'
export type VPos = 'top' | 'center' | 'bottom'
export type Align = 'left' | 'center' | 'right'

/** A crop window in the source video. cx/cy = center (0..1), zoom >= 1 (1 = biggest window that fits). */
export interface Region {
  cx: number
  cy: number
  zoom: number
}

export interface TextStyle {
  font: string // font id from fonts.ts
  weight: number
  italic: boolean
  size: number // % of output width
  color: string
  uppercase: boolean
  align: Align
  lineHeight: number // 0.9..1.8
  letterSpacing: number // % of font size, -5..30
  maxWidth: number // % of output width
  outline: boolean
  outlineColor: string
  outlineWidth: number // % of font size
  shadow: boolean
  shadowColor: string
  shadowBlur: number // % of font size
  shadowOffset: number // % of font size
  box: boolean
  boxColor: string
  boxOpacity: number // 0..1
  boxRadius: number // % of font size
  boxPadding: number // % of font size
}

export interface TextLayer {
  id: string
  kind: 'text' | 'partLabel'
  enabled: boolean
  /** Text for all parts. For part labels: a template with {n} and {total}. */
  text: string
  /** Different text for each part (text layers only). */
  perPart: boolean
  partTexts: string[]
  x: number // 0..1 horizontal anchor
  y: number // 0..1 vertical center
  style: TextStyle
}

/** An emoji placed on the video like a sticker. */
export interface Sticker {
  id: string
  emoji: string
  x: number // 0..1 center
  y: number // 0..1 center
  size: number // % of output width
  rotation: number // degrees
  opacity: number // 0..1
  shadow: boolean
  /** Show only between these times of the source video (seconds); both null = the whole video. */
  from: number | null
  to: number | null
  /** Show only on this part (1-based); null = every part. */
  part: number | null
}

export type LogoShape = 'original' | 'rounded' | 'circle'

export interface LogoSettings {
  dataUrl: string | null
  x: number // 0..1 center
  y: number // 0..1 center
  size: number // % of output width
  opacity: number
  shape: LogoShape
  border: boolean
  borderColor: string
  shadow: boolean
}

/** The framing settings that belong to one layout section. */
export const FRAME_KEYS = ['crop', 'splitTop', 'splitBottom', 'splitRatio', 'fitPosition', 'fitZoom', 'aiFraming'] as const
export type FrameKey = (typeof FRAME_KEYS)[number]
export type SectionFrame = Partial<Pick<Settings, FrameKey>>

export interface Settings {
  aspect: AspectId
  resolution: 1080 | 720 | 540
  quality: Quality

  layout: LayoutMode
  /** Layout changes over time: cut times (seconds) and one layout per section (see layoutTimeline.ts). */
  layoutCuts: number[]
  layoutSegs: LayoutMode[]
  /** Framing of each section (same length as layoutSegs), so every section keeps its own crop / split boxes / position. */
  layoutFrames?: SectionFrame[]
  blurStrength: number // 1..10
  bgDim: number // 0..0.6
  bgColor: string
  fitPosition: VPos
  fitZoom: number // 1..1.8
  /** How tight AI frames people: face & shoulders, person (with their vehicle), or wide. */
  aiFraming: 'close' | 'medium' | 'wide'
  crop: Region
  splitTop: Region
  splitBottom: Region
  splitRatio: number // share of height for the top panel
  splitDivider: boolean
  splitDividerColor: string
  splitDividerWidth: number // px at 1080 wide

  splitMode: SplitMode
  partSeconds: number
  partsCount: number
  ranges: string
  trimStart: number
  trimEnd: number | null
  minLastPart: number
  lastPartRule: LastPartRule

  layers: TextLayer[]
  stickers: Sticker[]
  logo: LogoSettings

  mute: boolean
  volume: number // 0.5..2
  videoFade: boolean
  audioFade: boolean
  fadeSeconds: number

  /** Added music: mixed under the original sound, or replacing it. */
  musicMode: 'mix' | 'replace'
  musicVolume: number // 0..2
  /** Seconds into the song where the music starts. */
  musicStart: number
  /** Each Short starts the song at musicStart, or the song continues from one Short to the next. */
  musicAcross: 'same' | 'continue'
  /** Play the song again from the beginning if it ends before the Short does. */
  musicLoop: boolean
  voiceVolume: number // 0..2
  /** Lower the music while the original sound or the voiceover is loud. */
  duck: boolean
  duckStrength: number // 0.3..0.85: how much the music is lowered
}

export interface SourceInfo {
  file: File
  url: string
  width: number
  height: number
  duration: number
}

export interface Part {
  index: number
  start: number
  end: number
}

export interface PartResult {
  index: number
  start: number
  end: number
  blob: Blob
  url: string
  name: string
}
