// Makes real videos through the MCP server and checks the files. Test videos are generated with ffmpeg.
// NS_TEST_VIDEO=<file with people> also runs the AI tests on a real video.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { ffmpegPath, probe, run } from '../src/ffmpeg.js'
import { spawnSync } from 'node:child_process'
import { connect } from './helpers.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ns test's é-"))
const f = (n) => path.join(dir, n)
let t
let bin
const ff = async (...a) => {
  const r = await run(['-hide_banner', ...a, '-y'])
  assert.equal(r.code, 0, r.log.slice(-5).join('\n'))
}
/** Mean colour of an area (shares of the picture) at a time. */
function colour(file, at, [x, y, w, h] = [0, 0, 1, 1]) {
  const r = spawnSync(bin, ['-hide_banner', '-loglevel', 'error', ...(at ? ['-ss', String(at)] : []), '-i', file, '-frames:v', '1', '-vf', `crop=iw*${w}:ih*${h}:iw*${x}:ih*${y},scale=1:1:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1e7 })
  assert.equal(r.stdout.length, 3, String(r.stderr))
  return [...r.stdout]
}
const near = (a, b, d = 40) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= d), `colour ${a} is not near ${b}`)
/** Loudness in dB of a stretch of the sound. */
async function loud(file, from, len, filter = '') {
  const r = await run(['-hide_banner', '-ss', String(from), '-t', String(len), '-i', file, '-af', `${filter}volumedetect`, '-f', 'null', '-'])
  return parseFloat(/mean_volume: (-?[\d.]+|-inf)/.exec(r.log.join('\n'))?.[1] ?? '-99')
}
let n = 0
const make = (o) => t.call('make_shorts', { video: f('wide.mp4'), output_folder: f('out' + ++n), layout: 'fit', resolution: 540, quality: 'fast', ...o }).then((r) => r.data)

before(async () => {
  bin = await ffmpegPath()
  // Left half red, right half blue, with a green top strip; 12 s with a 440 Hz tone.
  await ff('-f', 'lavfi', '-i', 'color=red:s=1280x720:r=30:d=12', '-f', 'lavfi', '-i', 'sine=440:d=12', '-vf', 'drawbox=640:0:640:720:blue:fill,drawbox=0:0:1280:72:lime:fill', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f('wide.mp4'))
  await Promise.all([
    ff('-i', f('wide.mp4'), '-an', '-c:v', 'copy', f('silent.mp4')),
    ff('-display_rotation', '90', '-i', f('wide.mp4'), '-t', '4', '-c', 'copy', f('phone.mp4')),
    ff('-i', f('wide.mp4'), '-t', '3', '-c:v', 'prores_ks', '-c:a', 'pcm_s16le', f('camera.mov')),
    ff('-f', 'lavfi', '-i', 'sine=2000:d=3', f('song.mp3')),
    ff('-f', 'lavfi', '-i', 'sine=5000:d=2', f('voice.wav')),
    ff('-f', 'lavfi', '-i', 'color=yellow:s=200x200:d=1', '-frames:v', '1', f('logo.png')),
  ])
  t = await connect()
})
after(async () => {
  await t.close()
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

describe('making Shorts', { concurrency: 4 }, () => {
  test('info: size, sound, rotated phone video, ProRes', async () => {
    const a = (await t.call('video_info', { video: f('wide.mp4') })).data
    assert.deepEqual([a.width, a.height, a.fps, a.has_sound, a.orientation], [1280, 720, 30, true, 'landscape'])
    const b = (await t.call('video_info', { video: f('phone.mp4') })).data
    assert.deepEqual([b.width, b.height, b.orientation], [720, 1280, 'vertical'])
    assert.equal((await t.call('video_info', { video: f('silent.mp4') })).data.has_sound, false)
    assert.equal((await t.call('video_info', { video: f('camera.mov') })).data.codec, 'prores')
  })
  test('view_frames: count and times', async () => {
    assert.equal((await t.call('view_frames', { video: f('wide.mp4'), count: 3 })).images.length, 3)
    assert.equal((await t.call('view_frames', { video: f('wide.mp4'), times: [0, 11.99] })).images.length, 2)
    await assert.rejects(t.call('view_frames', { video: f('wide.mp4'), times: [99] }), /after the end/)
  })
  test('sizes: 9:16, 4:5, 1:1 and 1080, 720, 540', async () => {
    for (const [aspect, resolution, w, h] of [['9:16', 1080, 1080, 1920], ['4:5', 720, 720, 900], ['1:1', 540, 540, 540]]) {
      const r = await make({ aspect, resolution, clips: [{ start: 1, end: 2 }] })
      const p = await probe(r.shorts[0].file)
      assert.deepEqual([p.video.width, p.video.height, p.audio], [w, h, true])
      assert.ok(Math.abs(p.duration - 1) < 0.1, String(p.duration))
    }
  })
  test('layouts by hand: crop left and right, split, colour, fit, blur', async () => {
    const one = { clips: [{ start: 0, end: 1 }], ai_follow: false }
    const file = async (o) => (await make({ ...one, ...o })).shorts[0].file
    const mid = [0.4, 0.45, 0.2, 0.1]
    near(colour(await file({ layout: 'crop', crop: { x: 0.2 } }), 0.5, mid), [254, 0, 0])
    near(colour(await file({ layout: 'crop', crop: { x: 0.8, zoom: 2 } }), 0.5, mid), [0, 0, 254])
    const sp = await file({ layout: 'split', split: { top: { x: 0.2, y: 0.7, zoom: 2 }, bottom: { x: 0.8, y: 0.7, zoom: 2 }, divider_color: '#ffffff' } })
    near(colour(sp, 0.5, [0.3, 0.2, 0.4, 0.1]), [254, 0, 0])
    near(colour(sp, 0.5, [0.3, 0.7, 0.4, 0.1]), [0, 0, 254])
    near(colour(sp, 0.5, [0.3, 0.499, 0.4, 0.002]), [255, 255, 255], 70)
    near(colour(await file({ layout: 'color', background_color: '#00aa88' }), 0.5, [0.3, 0.05, 0.4, 0.05]), [0, 170, 136], 20)
    near(colour(await file({ layout: 'fit' }), 0.5, [0.3, 0.05, 0.4, 0.05]), [0, 0, 0], 10)
    const bl = colour(await file({ layout: 'blur' }), 0.5, [0.05, 0.85, 0.1, 0.05])
    assert.ok(Math.max(...bl) > 60, `blur background is not dark: ${bl}`)
  })
  test('sections: a different layout after 2 s, sound stays in sync', async () => {
    const r = await make({ clips: [{ start: 0, end: 4 }], sections: [{ start: 0, layout: 'crop', crop: { x: 0.2 } }, { start: 2, layout: 'crop', crop: { x: 0.8 } }] })
    const file = r.shorts[0].file
    const mid = [0.4, 0.45, 0.2, 0.1]
    near(colour(file, 1.8, mid), [254, 0, 0])
    near(colour(file, 2.2, mid), [0, 0, 254])
    assert.ok(Math.abs((await probe(file)).duration - 4) < 0.1)
    assert.equal(r.layout.length, 2)
  })
  test('cutting: part length, number of parts, trim, last piece', async () => {
    const spans = (r) => r.shorts.map((x) => [x.start, x.end])
    assert.equal((await make({ part_seconds: 5, last_part: 'keep' })).shorts.length, 3)
    const five = spans(await make({ part_seconds: 5, last_part: 'drop' }))
    assert.deepEqual(five, [[0, 5], [5, 10]])
    const merged = spans(await make({ part_seconds: 5 }))
    assert.equal(merged.length, 2)
    assert.ok(merged[1][1] >= 12)
    assert.deepEqual(spans(await make({ parts: 3, trim_start: 1, trim_end: 7 })), [[1, 3], [3, 5], [5, 7]])
  })
  test('text, part label, sticker with times, logo', async () => {
    const r = await make({
      layout: 'color', background_color: '#000000', parts: 2, trim_end: 6,
      titles: [{ text_per_short: ['████', '████'], y: 0.2, size: 20, color: '#00ff00', outline_color: '#00ff00', font: 'anton' }],
      part_label: { y: 0.85, box_color: '#ff00ff', box_opacity: 1, size: 8 },
      stickers: [{ emoji: '🟨', x: 0.2, y: 0.1, size: 20, from: 1, to: 2 }],
      logo: { path: f('logo.png'), x: 0.85, y: 0.08, size: 20, opacity: 1 },
    })
    assert.equal(r.shorts.length, 2)
    for (const s of r.shorts) {
      const c = colour(s.file, 0.5, [0.45, 0.19, 0.1, 0.02])
      assert.ok(c[1] > 90 && c[1] > c[0], `title: ${c}`)
      near(colour(s.file, 0.5, [0.82, 0.07, 0.05, 0.02]), [255, 255, 0], 60)
      const l = colour(s.file, 0.5, [0.4, 0.83, 0.2, 0.04])
      assert.ok(l[0] > 80 && l[2] > 80, `label: ${l}`)
    }
    const at = (x) => Math.max(...colour(r.shorts[0].file, x, [0.17, 0.09, 0.06, 0.02]))
    assert.ok(at(1.5) > 120 && at(0.5) < 30 && at(2.5) < 30, 'the sticker shows only from 1 to 2 s')
  })
  test('sound: mute, no sound track, music loop, replace, voiceover, fades, lower music', async () => {
    const clip = { clips: [{ start: 0, end: 6 }] }
    const only = (hz) => `bandpass=f=${hz}:width_type=h:w=100,`.repeat(4) // four in a row: one alone lets other tones through
    const file = async (o) => (await make({ ...clip, ...o })).shorts[0].file
    assert.equal((await probe(await file({ sound: { mute: true } }))).audio, false)
    assert.equal((await probe((await make({ ...clip, video: f('silent.mp4') })).shorts[0].file)).audio, false)
    const rep = await file({ music: { path: f('song.mp3'), volume: 1, replace_original: true } })
    assert.ok((await loud(rep, 4, 1, only(2000))) > -40, 'the 3 s song plays again')
    assert.ok((await loud(rep, 1, 1, only(440))) < -45, 'original sound is gone')
    const once = await file({ music: { path: f('song.mp3'), volume: 1, replace_original: true, loop: false } })
    assert.ok((await loud(once, 4, 1)) < -60)
    const vo = await file({ voiceover: { path: f('voice.wav'), start: 3 } })
    assert.ok((await loud(vo, 1, 1, only(5000))) < -45 && (await loud(vo, 3.5, 1, only(5000))) > -40)
    const fade = await file({ sound: { fade: true }, video_fade: true, fade_seconds: 1 })
    assert.ok((await loud(fade, 0, 0.2)) < (await loud(fade, 3, 0.2)) - 8)
    assert.ok(Math.max(...colour(fade, 0, [0.1, 0.45, 0.2, 0.1])) < 40)
    const m = { path: f('song.mp3'), volume: 0.5 }
    const [a, b] = [await file({ music: m }), await file({ music: { ...m, lower_when_talking: true, lower_strength: 0.85 } })]
    assert.ok((await loud(b, 2, 1, only(2000))) < (await loud(a, 2, 1, only(2000))) - 3, 'music is lower under the voice')
  })
  test('other videos: phone (rotated), ProRes, without sound', async () => {
    for (const v of ['phone.mp4', 'camera.mov', 'silent.mp4']) {
      const r = await make({ video: f(v), layout: 'auto', trim_end: 2 })
      const p = await probe(r.shorts[0].file)
      assert.deepEqual([p.video.width, p.video.height], [540, 960])
    }
  })
  test('preview looks like the finished video and saves nothing', async () => {
    const o = { layout: 'crop', ai_follow: false, crop: { x: 0.2 }, titles: [{ text: 'Hello', y: 0.3 }] }
    const r = await t.call('preview_shorts', { video: f('wide.mp4'), ...o, preview_times: [1, 11.99] })
    assert.equal(r.images.length, 2)
    fs.writeFileSync(f('pre.jpg'), r.images[0])
    const file = (await make({ ...o, clips: [{ start: 0, end: 2 }] })).shorts[0].file
    const area = [0.3, 0.27, 0.4, 0.06]
    near(colour(f('pre.jpg'), 0, area), colour(file, 1, area), 12)
    assert.equal(fs.existsSync(f('NineSixteenAI')), false)
  })
  test('files are never replaced', async () => {
    const o = { output_folder: f('same'), clips: [{ start: 0, end: 1 }] }
    const [a, b] = [await make(o), await make(o)]
    assert.notEqual(a.shorts[0].file, b.shorts[0].file)
    assert.equal(fs.readdirSync(f('same')).length, 2)
  })
  test('clear errors', async () => {
    const v = f('wide.mp4')
    await assert.rejects(t.call('video_info', { video: f('nope.mp4') }), /file not found/)
    await assert.rejects(t.call('video_info', { video: 'https://example.com/a.mp4' }), /not web addresses/)
    await assert.rejects(t.call('video_info', { video: 'a.mp4' }), /full path/)
    await assert.rejects(t.call('video_info', { video: f('song.mp3') }), /no video/)
    await assert.rejects(make({ clips: [{ start: 50, end: 60 }] }), /outside the video/)
    await assert.rejects(make({ music: { path: f('logo.png') } }), /no sound/)
    await assert.rejects(t.call('preview_shorts', { video: v, layout: 'fit', trim_end: 3, preview_times: [9] }), /not inside any/)
    await assert.rejects(t.call('make_shorts', { video: v, layout: 'zigzag' }), /layout/)
    await assert.rejects(t.call('job_status', { job_id: '999' }), /no job/)
  })
})

test('AI on a real video', { skip: !process.env.NS_TEST_VIDEO }, async () => {
  const video = process.env.NS_TEST_VIDEO
  const a = (await t.call('analyze_video', { video })).data
  assert.ok(a.scenes.some((s) => s.seen.includes('person')))
  for (const layout of ['auto', 'crop', 'split']) {
    const r = await make({ video, layout })
    assert.ok(r.layout.some((x) => x.ai_follows), layout)
    assert.ok(Math.abs((await probe(r.shorts[0].file)).duration - (await probe(video)).duration) < 0.2)
  }
})
test('cancel stops a job', async () => {
  await ff('-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30:d=240', '-c:v', 'libx264', '-preset', 'ultrafast', f('long.mp4'))
  const p = t.raw('make_shorts', { video: f('long.mp4'), layout: 'blur', output_folder: f('long') })
  await new Promise((r) => setTimeout(r, 2500))
  // Job numbers count up: the running one is the newest that exists.
  let id = 200
  for (; id > 0; id--) if (!(await t.raw('cancel_job', { job_id: String(id) })).isError) break
  assert.match((await p).content[0].text, /Cancelled/)
  assert.deepEqual(fs.readdirSync(f('long')), [])
})
