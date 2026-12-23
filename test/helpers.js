import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import path from 'node:path'
export async function connect() {
  const c = new Client({ name: 'test', version: '1' })
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [path.resolve(import.meta.dirname, '../src/index.js')], stderr: 'inherit' }))
  const raw = async (name, args) => c.callTool({ name, arguments: args }, undefined, { timeout: 60_000 })
  /** Calls a tool and waits for its job to end. */
  const call = async (name, args) => {
    let r = await raw(name, args)
    for (;;) {
      const t = r.content[0].text ?? ''
      if (r.isError) throw new Error(t)
      const j = t.startsWith('{') ? JSON.parse(t) : {}
      if (!j.job_id) break
      r = await raw('job_status', { job_id: j.job_id })
    }
    const last = [...r.content].reverse().find((x) => x.type === 'text').text
    return { images: r.content.filter((x) => x.type === 'image').map((x) => Buffer.from(x.data, 'base64')), data: last.startsWith('{') ? JSON.parse(last) : last }
  }
  return { client: c, raw, call, close: () => c.close() }
}
