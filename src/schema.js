// The options of the tools. Descriptions are written for the AI that calls them.
import { z } from 'zod'

const FONTS = ['anton', 'bebas-neue', 'oswald', 'archivo-black', 'montserrat', 'bungee', 'righteous', 'luckiest-guy', 'bangers', 'lilita-one', 'chewy', 'bubblegum-sans', 'fredoka', 'baloo-2', 'poppins', 'inter', 'roboto', 'nunito', 'pacifico', 'permanent-marker', 'caveat', 'playfair-display', 'merriweather', 'noto-sans-devanagari']
const STYLES = ['YouTube Bold', 'Kids Bubble', 'Clean White', 'Subtitle', 'Meme', 'Neon', 'Handwritten', 'Red Box', 'Yellow Box']
const unit = z.number().min(0).max(1)
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #ff0033')
const sec = z.number().min(0)
const LAYOUT = z.enum(['crop', 'split', 'blur', 'color', 'fit'])
const box = z.object({ x: unit.optional(), y: unit.optional(), zoom: z.number().min(1).max(4).optional() }).strict()

export const videoPath = z.string().min(1).describe('Full path of a video file on this computer')

const look = {
  style: z.enum(STYLES).optional().describe('Ready-made look. The other fields change parts of it.'),
  font: z.enum(FONTS).optional().describe('noto-sans-devanagari is for Hindi'),
  weight: z.number().int().optional().describe('400, 700, 800 or 900'),
  italic: z.boolean().optional(),
  size: z.number().min(1).max(40).optional().describe('Text height as % of the video width (titles: 6–10)'),
  color: color.optional(),
  uppercase: z.boolean().optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
  max_width: z.number().min(10).max(100).optional().describe('% of the video width before the text wraps'),
  outline_color: color.optional(),
  box_color: color.optional().describe('Adds a box behind the text'),
  box_opacity: unit.optional(),
  shadow: z.boolean().optional(),
}
const place = { x: unit.optional().describe('Middle of the item, 0 = left, 1 = right'), y: unit.optional().describe('Middle of the item, 0 = top, 1 = bottom') }

export const optionsShape = {
  layout: z.enum(['auto', 'crop', 'split', 'blur', 'color', 'fit']).default('auto').describe(
    'How the wide picture becomes vertical. auto = AI Auto Layout picks the best one for every scene. crop = fills the screen (AI Smart Crop follows the main person or action). split = two people, one above the other (AI Split Screen follows both). blur = whole picture with a blurred background. color = whole picture on a plain colour. fit = whole picture on black.'),
  ai_follow: z.boolean().default(true).describe('Let the AI follow people in crop and split. false = use the fixed positions in crop / split.'),
  framing: z.enum(['close', 'medium', 'wide']).optional().describe('How tight the AI frames people in crop'),
  crop: box.optional().describe('Crop position (centre) and zoom. The position is used when ai_follow is false.'),
  split: z.object({
    top: box.optional(), bottom: box.optional(),
    ratio: z.number().min(0.2).max(0.8).optional().describe('Share of the height for the top half'),
    divider: z.boolean().optional(), divider_color: color.optional(), divider_width: z.number().min(0).max(60).optional(),
  }).strict().optional().describe('Split Screen boxes (used when ai_follow is false) and the line between them'),
  sections: z.array(z.object({
    start: sec.describe('Seconds in the original video. The section lasts until the next one starts.'),
    layout: LAYOUT, framing: z.enum(['close', 'medium', 'wide']).optional(), ai_follow: z.boolean().optional(),
    crop: box.optional(), split_top: box.optional(), split_bottom: box.optional(),
  }).strict()).max(200).optional().describe('Different layouts at different times. Replaces layout. The first section always begins at 0.'),
  aspect: z.enum(['9:16', '4:5', '1:1']).default('9:16'),
  resolution: z.union([z.literal(1080), z.literal(720), z.literal(540)]).default(1080).describe('Width of the finished video'),
  quality: z.enum(['high', 'balanced', 'fast']).default('high'),
  blur_strength: z.number().min(1).max(10).optional(),
  background_dim: z.number().min(0).max(0.6).optional().describe('Darkens the blurred background'),
  background_color: color.optional().describe('For layout color'),
  fit_position: z.enum(['top', 'center', 'bottom']).optional().describe('Where the whole picture sits in blur, color and fit'),
  fit_zoom: z.number().min(1).max(1.8).optional().describe('Makes the picture bigger in blur, color and fit (cuts the sides a little)'),

  clips: z.array(z.object({ start: sec, end: sec }).strict()).max(100).optional().describe('Exact pieces to make, in seconds: one Short each. Use this when you picked the best moments.'),
  part_seconds: z.number().min(1).max(3600).optional().describe('Cut the whole video into Shorts of this length'),
  parts: z.number().int().min(1).max(100).optional().describe('Cut the whole video into this many equal Shorts'),
  last_part: z.enum(['merge', 'drop', 'keep']).optional().describe('With part_seconds: what to do with a last piece under 10 s'),
  trim_start: sec.optional().describe('Skip everything before this second'),
  trim_end: sec.optional().describe('Skip everything after this second'),

  titles: z.array(z.object({
    text: z.string().max(500).optional(), text_per_short: z.array(z.string().max(500)).max(100).optional().describe('Different text for each Short, in order'),
    ...place, ...look,
  }).strict()).max(10).optional().describe('Text on the video. Apps cover the top ~8%, the bottom ~20% and the right edge: keep y between 0.12 and 0.75.'),
  part_label: z.object({ text: z.string().max(100).optional().describe('Default "Part {n}/{total}"'), ...place, ...look }).strict().optional().describe('"Part 1/3" on each Short (shown only when there are 2 or more)'),
  stickers: z.array(z.object({
    emoji: z.string().min(1).max(16), ...place, size: z.number().min(2).max(80).optional().describe('% of the video width'), rotation: z.number().optional(), opacity: unit.optional(),
    from: sec.optional().describe('Show from this second of the original video'), to: sec.optional(), short: z.number().int().min(1).optional().describe('Only on this Short'),
  }).strict()).max(30).optional(),
  logo: z.object({ path: z.string().describe('Full path of a PNG, JPG or WebP picture'), ...place, size: z.number().min(2).max(80).optional(), opacity: unit.optional(), shape: z.enum(['original', 'rounded', 'circle']).optional(), border: z.boolean().optional(), shadow: z.boolean().optional() }).strict().optional(),

  sound: z.object({ mute: z.boolean().optional(), volume: z.number().min(0).max(2).optional(), fade: z.boolean().optional().describe('Fade the sound in and out') }).strict().optional().describe('Original sound of the video'),
  music: z.object({
    path: z.string().describe('Full path of an audio file'), volume: z.number().min(0).max(2).optional().describe('Default 0.3'), start: sec.optional().describe('Start this many seconds into the song'),
    replace_original: z.boolean().optional(), loop: z.boolean().optional(), continue_across_shorts: z.boolean().optional(),
    lower_when_talking: z.boolean().optional(), lower_strength: z.number().min(0.3).max(0.85).optional(),
  }).strict().optional(),
  voiceover: z.object({ path: z.string().describe('Full path of an audio file'), start: sec.optional().describe('Second of the original video where it starts'), volume: z.number().min(0).max(2).optional() }).strict().optional(),
  video_fade: z.boolean().optional().describe('Fade the picture from and to black'),
  fade_seconds: z.number().min(0.1).max(3).optional(),
}
