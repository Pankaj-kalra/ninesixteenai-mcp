// Long work runs as a job: AI apps stop waiting for a tool after about a minute, so a tool answers within
// that time with either the result or a job number to ask about later. Videos are made one after another.
const jobs = new Map()
let count = 0
let queue = Promise.resolve()

export function startJob(kind, work, { queued = false } = {}) {
  const ac = new AbortController()
  const job = { id: String(++count), kind, status: queued ? 'waiting' : 'running', progress: 0, message: 'Starting…', result: null, error: null, cancel: () => ac.abort() }
  const begin = async () => {
    if (ac.signal.aborted) throw new Error('Cancelled')
    job.status = 'running'
    return work({ signal: ac.signal, onProgress: (p) => Object.assign(job, { progress: Math.max(job.progress, Math.min(0.99, p.done)), message: p.message }) })
  }
  const p = queued ? queue.then(begin) : begin()
  if (queued) queue = p.catch(() => {})
  job.done = p.then(
    (result) => Object.assign(job, { status: 'done', progress: 1, result }),
    (e) => Object.assign(job, { status: ac.signal.aborted ? 'cancelled' : 'failed', error: String(e?.message ?? e) }),
  )
  jobs.set(job.id, job)
  if (jobs.size > 50) for (const [id, j] of jobs) if (!['running', 'waiting'].includes(j.status)) { jobs.delete(id); break }
  return job
}
export const getJob = (id) => jobs.get(String(id))
export const cancelAll = () => jobs.forEach((j) => j.cancel())

export async function waitFor(job, seconds, onTick) {
  const end = Date.now() + seconds * 1000
  while (['running', 'waiting'].includes(job.status) && Date.now() < end) {
    let t
    await Promise.race([job.done, new Promise((r) => (t = setTimeout(r, Math.min(1000, Math.max(0, end - Date.now())))))])
    clearTimeout(t)
    onTick?.(job)
  }
  return job
}
