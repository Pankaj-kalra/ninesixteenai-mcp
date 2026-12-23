/**
 * Added sound: background music and a recorded voiceover.
 * The same rules decide what plays when in the preview and in the exported Shorts.
 */
import type { Part, Settings } from './types'

export interface MusicTrack {
  file: File
  url: string
  name: string
  duration: number
  /** Loudness outline of the song (0..1), for the waveform picture. */
  peaks: number[]
}

export interface VoiceTrack {
  blob: Blob
  url: string
  /** Video time (seconds) where the voiceover starts. */
  start: number
  duration: number
  /** File extension that matches how the browser recorded it (webm, mp4, ogg). */
  ext: string
}

/** Reads a music file: its length and a small loudness outline for the waveform. */
export async function loadMusic(file: File): Promise<MusicTrack> {
  const buf = await file.arrayBuffer()
  // Decode at a low sample rate: plenty for a waveform and light on memory, even for long songs.
  const ctx = new OfflineAudioContext(1, 1, 8000)
  let audio: AudioBuffer
  try {
    audio = await ctx.decodeAudioData(buf)
  } catch {
    throw new Error("This audio file can't be read. Try an MP3, M4A or WAV file.")
  }
  const data = audio.getChannelData(0)
  const N = 600
  const step = Math.max(1, Math.floor(data.length / N))
  const peaks: number[] = []
  let max = 0
  for (let i = 0; i < N; i++) {
    let p = 0
    for (let j = i * step; j < Math.min(data.length, (i + 1) * step); j++) p = Math.max(p, Math.abs(data[j]))
    peaks.push(p)
    max = Math.max(max, p)
  }
  return {
    file,
    url: URL.createObjectURL(file),
    name: file.name,
    duration: audio.duration,
    peaks: peaks.map((p) => (max ? p / max : 0)),
  }
}

const sorted = (parts: Part[]) => [...parts].sort((a, b) => a.start - b.start)

/** Seconds of earlier Shorts before this part (for "continue across Shorts"). */
function elapsedBefore(parts: Part[], part: Part): number {
  let sum = 0
  for (const p of sorted(parts)) {
    if (p.start >= part.start) break
    sum += p.end - p.start
  }
  return sum
}

/**
 * Song position for a moment `elapsed` seconds into a part's music. When the song ends it plays
 * again from its beginning (if looping), otherwise the music stops (null).
 */
function songPos(s: Settings, songDur: number, elapsed: number): number | null {
  const p = s.musicStart + elapsed
  if (p < songDur) return p
  if (!s.musicLoop || songDur <= 0) return null
  return (p - songDur) % songDur
}

/** Where the song starts for this part (seconds into the song), or null for no music. */
export function musicOffsetForPart(s: Settings, music: { duration: number }, parts: Part[], part: Part): number | null {
  const before = s.musicAcross === 'continue' ? elapsedBefore(parts, part) : 0
  return songPos(s, music.duration, before)
}

/** Song position that should be heard at video time t (preview), or null for silence. */
export function musicPosAt(s: Settings, music: { duration: number }, parts: Part[], t: number): number | null {
  const part = parts.find((p) => t >= p.start && t < p.end)
  if (!part) return null
  const before = s.musicAcross === 'continue' ? elapsedBefore(parts, part) : 0
  return songPos(s, music.duration, before + (t - part.start))
}

/** Is the original video sound used? */
export const originalOn = (s: Settings, hasMusic: boolean) => !s.mute && !(hasMusic && s.musicMode === 'replace')

const f2 = (v: number) => v.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')

/**
 * ffmpeg pieces for the sound of one part: extra inputs (music, voice) and the audio graph.
 * Inputs 0 = video, 1 = overlay picture; music/voice come after.
 */
export function buildAudio(opts: {
  settings: Settings
  part: Part
  parts: Part[]
  hasAudio: boolean
  music?: { path: string; duration: number } | null
  voice?: { path: string; start: number; duration: number } | null
}): { inputs: string[]; graph: string | null; simple: string[] | null } {
  const { settings: s, part } = opts
  const D = part.end - part.start
  const inputs: string[] = []
  let next = 2

  // Music for this part
  let musicIdx = -1
  const musicCopies: number[] = []
  if (opts.music) {
    const off = musicOffsetForPart(s, opts.music, opts.parts, part)
    if (off != null) {
      // First play from the start point, then whole extra copies if the song must repeat.
      // (ffmpeg's -stream_loop restarts timestamps, which leaves extra audio in the file.)
      const songDur = Math.max(0.1, opts.music.duration)
      const first = songDur - off
      const extra = s.musicLoop && D > first ? Math.min(60, Math.ceil((D - first) / songDur)) : 0
      inputs.push('-ss', f2(off), '-i', opts.music.path)
      musicIdx = next++
      for (let k = 0; k < extra; k++) {
        inputs.push('-i', opts.music.path)
        musicCopies.push(next++)
      }
    }
  }

  // Voiceover that overlaps this part
  let voiceIdx = -1
  let voiceDelay = 0
  if (opts.voice && opts.voice.start < part.end && opts.voice.start + opts.voice.duration > part.start) {
    const off = Math.max(0, part.start - opts.voice.start)
    voiceDelay = Math.max(0, opts.voice.start - part.start)
    if (off > 0) inputs.push('-ss', f2(off))
    inputs.push('-i', opts.voice.path)
    voiceIdx = next++
  }

  const orig = opts.hasAudio && originalOn(s, !!opts.music)
  const fade =
    s.audioFade && D > s.fadeSeconds * 2
      ? [`afade=t=in:st=0:d=${s.fadeSeconds}`, `afade=t=out:st=${f2(D - s.fadeSeconds)}:d=${s.fadeSeconds}`]
      : []

  // Only the original sound: the simple, proven path.
  if (musicIdx < 0 && voiceIdx < 0) {
    if (!orig) return { inputs, graph: null, simple: null }
    const af: string[] = []
    if (Math.abs(s.volume - 1) > 0.01) af.push(`volume=${f2(s.volume)}`)
    af.push(...fade)
    return { inputs, graph: null, simple: af }
  }

  const chains: string[] = []
  const mix: string[] = []
  const side: string[] = []
  const wantDuck = s.duck && musicIdx >= 0
  if (orig) {
    chains.push(`[0:a]volume=${f2(s.volume)}${wantDuck ? ',asplit=2[ao][aos]' : '[ao]'}`)
    mix.push('[ao]')
    if (wantDuck) side.push('[aos]')
  }
  if (voiceIdx >= 0) {
    const ms = Math.round(voiceDelay * 1000)
    chains.push(
      `[${voiceIdx}:a]atrim=end=${f2(D - voiceDelay)},asetpts=PTS-STARTPTS,volume=${f2(s.voiceVolume)}` +
        (ms > 0 ? `,adelay=${ms}:all=1` : '') +
        (wantDuck ? ',asplit=2[av][avs]' : '[av]'),
    )
    mix.push('[av]')
    if (wantDuck) side.push('[avs]')
  }
  if (musicIdx >= 0) {
    const song = musicCopies.length
      ? `${[musicIdx, ...musicCopies].map((i) => `[${i}:a]`).join('')}concat=n=${musicCopies.length + 1}:v=0:a=1,`
      : `[${musicIdx}:a]`
    chains.push(`${song}atrim=end=${f2(D)},asetpts=PTS-STARTPTS,volume=${f2(s.musicVolume)}[am]`)
    if (wantDuck && side.length) {
      let sc = side[0]
      if (side.length > 1) {
        chains.push(`${side.join('')}amix=inputs=${side.length}:duration=longest:normalize=0[sc]`)
        sc = '[sc]'
      }
      // Music gets quieter while the voice / original sound is loud.
      const ratio = (2 + s.duckStrength * 14).toFixed(1)
      chains.push(`[am]${sc}sidechaincompress=threshold=0.04:ratio=${ratio}:attack=20:release=400[amd]`)
      mix.push('[amd]')
    } else mix.push('[am]')
  }

  const tail = ['apad', `atrim=end=${f2(D)}`, ...fade]
  if (mix.length > 1) chains.push(`${mix.join('')}amix=inputs=${mix.length}:duration=longest:normalize=0,${tail.join(',')}[aout]`)
  else chains.push(`${mix[0]}${tail.join(',')}[aout]`)
  return { inputs, graph: chains.join(';'), simple: null }
}

/**
 * Turns a browser recording (usually WebM/Opus without a proper length) into a plain WAV file.
 * WAV plays and seeks reliably everywhere, has an exact duration, and lets us check for silence.
 */
export async function recordingToWav(rec: Blob): Promise<{ blob: Blob; duration: number; peak: number }> {
  const ctx = new OfflineAudioContext(1, 1, 48000)
  const buf = await ctx.decodeAudioData(await rec.arrayBuffer())
  const n = buf.length
  const mono = new Float32Array(n)
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c)
    for (let i = 0; i < n; i++) mono[i] += d[i] / buf.numberOfChannels
  }
  let peak = 0
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(mono[i]))
  const sr = buf.sampleRate
  const out = new DataView(new ArrayBuffer(44 + n * 2))
  const str = (o: number, s: string) => [...s].forEach((ch, i) => out.setUint8(o + i, ch.charCodeAt(0)))
  str(0, 'RIFF')
  out.setUint32(4, 36 + n * 2, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  out.setUint32(16, 16, true)
  out.setUint16(20, 1, true)
  out.setUint16(22, 1, true)
  out.setUint32(24, sr, true)
  out.setUint32(28, sr * 2, true)
  out.setUint16(32, 2, true)
  out.setUint16(34, 16, true)
  str(36, 'data')
  out.setUint32(40, n * 2, true)
  for (let i = 0; i < n; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, mono[i])) * 0x7fff, true)
  return { blob: new Blob([out.buffer], { type: 'audio/wav' }), duration: buf.duration, peak }
}
