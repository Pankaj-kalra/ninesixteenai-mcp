#!/usr/bin/env node
// NineSixteenAI MCP server: wide videos to 9:16 Shorts, on this computer. https://ninesixteenai.com
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import fs from 'node:fs'
import { z } from 'zod'
import { closeBrowser, withPage } from './browser.js'
import { ffmpegPath } from './ffmpeg.js'
import { cancelAll, getJob, startJob, waitFor } from './jobs.js'
import { optionsShape, videoPath } from './schema.js'
import * as studio from './studio.js'

const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const WAIT = 45 // seconds a tool waits before it answers with a job number

// npx ninesixteenai-mcp --setup: downloads what is needed and checks this computer, for people (not for AI apps).
if (process.argv.includes('--setup')) {
  try {
    console.log('NineSixteenAI MCP: checking your computer. The first time can take a few minutes.')
    await ffmpegPath()
    console.log('  ffmpeg: OK')
    await withPage({}, () => true)
    console.log('  Chrome or Edge: OK')
    console.log('Ready. Now connect your AI app: https://github.com/Pankaj-kalra/ninesixteenai-mcp#set-up')
    await closeBrowser()
    process.exit(0)
  } catch (e) {
    console.error('Not ready: ' + (e?.message ?? e))
    process.exit(1)
  }
}

const server = new McpServer({ name: 'ninesixteenai', title: 'NineSixteenAI', version, websiteUrl: 'https://ninesixteenai.com' }, {
  instructions:
    'Turns wide videos on this computer into vertical Shorts, Reels and TikToks. Nothing is uploaded. ' +
    'Good order: video_info, then view_frames or analyze_video to understand the video, then preview_shorts and LOOK at the pictures (faces cut off? text over a face?), fix the options, then make_shorts with the same options. ' +
    'It does not transcribe speech and does not pick the best moments by itself: choose clips from what you see, from a transcript the user gives, or ask the user. ' +
    'All times are seconds in the original video. Long work returns a job_id: call job_status until it is done.',
})

const text = (o) => ({ type: 'text', text: typeof o === 'string' ? o : JSON.stringify(o, null, 1) })
const fail = (e) => ({ isError: true, content: [text(String(e?.message ?? e))] })
const pictures = (list, label) => list.flatMap((p) => [text(`${label} ${p.time} s`), { type: 'image', data: p.jpeg, mimeType: 'image/jpeg' }])

function answer(job) {
  if (job.status === 'done') return job.result
  if (job.status === 'failed') return fail(job.error)
  if (job.status === 'cancelled') return { content: [text('Cancelled.')] }
  return { content: [text({ job_id: job.id, status: job.status, percent: Math.round(job.progress * 100), doing: job.message, next: 'Call job_status with this job_id.' })] }
}
async function runJob(kind, work, extra, opts) {
  const job = startJob(kind, work, opts)
  const token = extra._meta?.progressToken
  let sent = -1
  await waitFor(job, WAIT, (j) => {
    const v = Math.round(j.progress * 100)
    if (token === undefined || v <= sent) return
    sent = v
    extra.sendNotification({ method: 'notifications/progress', params: { progressToken: token, progress: v, total: 100, message: j.message } }).catch(() => {})
  })
  return answer(job)
}
const safe = (fn) => async (args, extra) => {
  try {
    return await fn(args, extra)
  } catch (e) {
    return fail(e)
  }
}
const readOnly = { readOnlyHint: true, openWorldHint: false }

server.registerTool('video_info', { title: 'Video info', description: 'Length, size, frame rate and sound of a video file.', inputSchema: { video: videoPath }, annotations: readOnly },
  safe(({ video }, extra) => runJob('video_info', async () => ({ content: [text(await studio.info(video))] }), extra)))

server.registerTool('view_frames', {
  title: 'Look at the video', description: 'Returns still pictures of the ORIGINAL video, so you can see what happens in it and choose good moments.',
  inputSchema: { video: videoPath, times: z.array(z.number().min(0)).max(12).optional().describe('Seconds to look at'), count: z.number().int().min(1).max(12).default(8).describe('Without times: this many pictures spread over the whole video') },
  annotations: readOnly,
}, safe(({ video, times, count }, extra) => runJob('view_frames', async () => ({ content: pictures(await studio.frames(video, times, count), 'Original video at') }), extra)))

server.registerTool('analyze_video', {
  title: 'AI scan', description: 'The AI looks through the video on this computer: scenes, camera cuts, people and things it sees, the layout it suggests for every scene, and an empty start or end. preview_shorts and make_shorts reuse the scan.',
  inputSchema: { video: videoPath, start: z.number().min(0).optional(), end: z.number().min(0).optional().describe('Only look at a part of a long video') }, annotations: readOnly,
}, safe(({ video, start, end }, extra) => runJob('analyze_video', async (ctl) => ({ content: [text(await studio.analyze(video, { start, end }, ctl))] }), extra)))

server.registerTool('preview_shorts', {
  title: 'Preview', description: 'Pictures of the FINISHED vertical video with these options: framing, text, stickers and logo exactly as make_shorts will make them. No video is saved. Always look at a preview before make_shorts.',
  inputSchema: { video: videoPath, preview_times: z.array(z.number().min(0)).max(8).optional().describe('Seconds in the original video, inside the Shorts. Without it: a few moments are picked.'), ...optionsShape }, annotations: readOnly,
}, safe(({ video, preview_times, ...o }, extra) => runJob('preview_shorts', async (ctl) => {
  const r = await studio.preview(video, o, preview_times, ctl)
  return { content: [...pictures(r.pictures, 'Finished Short, original time'), text({ shorts: r.shorts, layout: r.layout, notes: r.notes })] }
}, extra)))

server.registerTool('make_shorts', {
  title: 'Make the Shorts', description: 'Makes the finished MP4 files with these options and saves them on this computer. Existing files are never replaced. Without clips, part_seconds or parts, the whole video becomes one Short.',
  inputSchema: { video: videoPath, output_folder: z.string().optional().describe('Full path. Default: a NineSixteenAI folder next to the video.'), ...optionsShape },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
}, safe(({ video, output_folder, ...o }, extra) => runJob('make_shorts', async (ctl) => ({ content: [text(await studio.make(video, o, output_folder, ctl))] }), extra, { queued: true })))

const jobId = z.string().describe('The job_id from an earlier answer')
server.registerTool('job_status', { title: 'Job status', description: 'Waits up to 45 seconds for a running job, then returns its result or how far it is.', inputSchema: { job_id: jobId }, annotations: readOnly },
  safe(async ({ job_id }) => {
    const job = getJob(job_id)
    return job ? answer(await waitFor(job, WAIT)) : fail(`There is no job ${job_id}. Jobs are forgotten when the app restarts.`)
  }))
server.registerTool('cancel_job', { title: 'Cancel job', description: 'Stops a running job. Shorts that are already finished stay on the computer.', inputSchema: { job_id: jobId }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
  safe(async ({ job_id }) => {
    const job = getJob(job_id)
    if (!job) return fail(`There is no job ${job_id}.`)
    job.cancel()
    await waitFor(job, 10)
    return { content: [text(job.status === 'cancelled' ? 'Cancelled.' : `The job had already ended (${job.status}).`)] }
  }))

let leaving = false
async function leave() {
  if (leaving) return
  leaving = true
  setTimeout(() => process.exit(0), 5000).unref()
  cancelAll()
  await closeBrowser()
  try {
    studio.cleanTemp()
  } catch { /* a file is still in use; the system cleans its temp folder */ }
  process.exit(0)
}
process.stdin.on('close', leave)
process.stdin.on('end', leave)
process.on('SIGINT', leave)
process.on('SIGTERM', leave)
await server.connect(new StdioServerTransport())
// Get ffmpeg ready in the background; a tool that needs it waits, and reports the problem if there is one.
ffmpegPath().catch(() => {})
