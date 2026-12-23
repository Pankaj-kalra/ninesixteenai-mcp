/**
 * Stands in for @ffmpeg/ffmpeg: same calls as ffmpeg.wasm, but every command runs in the native ffmpeg
 * on this computer (src/ffmpeg.js), so the website's export code works here unchanged, only much faster.
 */
interface ExecResult { code: number; log: string[] }
declare global {
  interface Window {
    nsFF: (req: Record<string, unknown>) => Promise<unknown>
    nsLog?: (line: string) => void
  }
}
export enum FFFSType { WORKERFS = 'WORKERFS' }

export class FFmpeg {
  private listeners: Array<(e: { message: string }) => void> = []
  on(_event: 'log', cb: (e: { message: string }) => void) {
    this.listeners.push(cb)
  }
  private emit(message: string) {
    for (const l of this.listeners) l({ message })
  }
  async load(_opts?: unknown) {
    // Progress lines arrive while a command is running.
    window.nsLog = (line) => this.emit(line)
    return true
  }
  terminate() {}
  async createDir(_dir: string) {}
  async mount(_type: unknown, _opts: unknown, _dir: string) {}
  async unmount(_dir: string) {}
  async exec(args: string[]): Promise<number> {
    const r = (await window.nsFF({ op: 'exec', args })) as ExecResult
    for (const line of r.log) this.emit(line)
    return r.code
  }
  async writeFile(path: string, data: Uint8Array | string) {
    let b64 = ''
    if (typeof data === 'string') b64 = btoa(data)
    else for (let i = 0; i < data.length; i += 0x6000) b64 += btoa(String.fromCharCode(...data.subarray(i, i + 0x6000)))
    await window.nsFF({ op: 'write', path, b64 })
  }
  /** Finished videos stay on disk: the server takes them from there. */
  async readFile(path: string): Promise<Uint8Array> {
    await window.nsFF({ op: 'finished', path })
    return new Uint8Array(0)
  }
  async deleteFile(path: string) {
    await window.nsFF({ op: 'delete', path })
  }
}

export const toBlobURL = async (_url: string, _mime: string) => ''
