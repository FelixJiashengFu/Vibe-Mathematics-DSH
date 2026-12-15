import { fork } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createWorkspace, executable, createSubprocess } from './workspace.mjs'
import { channel } from './channel.mjs'
import { CodexClient } from './app-server.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
export const execMode = process.env.VIBE_MATH_EXEC || 'off'
export const codexPath = process.env.VIBE_MATH_CODEX || executable('codex')

// The confined research process cannot spawn even a shell. It sends typed
// requests back to the MCP process, which owns the CLI and optional compilers.
// Never pass --permission / NODE_OPTIONS on to the user's Codex executable.
export function runtime(workspace, onExit) {
  const ws = createWorkspace(workspace)
  const sub = createSubprocess(ws, execMode)
  const threads = new Map(), processes = new Map()
  const client = new CodexClient({ command: codexPath })
  const cwd = ws.root
  if (cwd.includes('*')) throw new Error('Workspace may not contain permission wildcards')
  const child = fork(new URL('runtime.mjs', import.meta.url), [], {
    cwd, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, VIBE_MATH_DEBUG: process.env.VIBE_MATH_DEBUG },
    execArgv: ['--permission', '--allow-fs-read=' + root, '--allow-fs-read=' + cwd, '--allow-fs-write=' + cwd],
  })
  child.stdout.resume()
  child.stderr.on('data', chunk => {
    if (process.env.VIBE_MATH_DEBUG === '1') process.stderr.write(chunk)
  })
  let closed = false
  async function end() {
    if (closed) return
    closed = true
    onExit()
    sub?.close()
    await client.close()
  }
  child.once('error', end)
  child.once('exit', end)
  const request = channel(child, async (method, { key, spec, data }) => {
    if (closed) throw new Error('Host closed')
    if (method === 'start') {
      const seat = await client.start({ ...spec, cwd,
        execute: (name, args) => request('execute', { key, name, args }) })
      threads.set(key, seat)
      return { id: seat.id, model: seat.model }
    }
    if (method === 'resolve' && sub) return sub.resolveExecutable(data)
    if (method === 'spawn' && sub) {
      const h = sub.spawn(spec)
      processes.set(key, h)
      try {
        const outcome = await h.done
        return { outcome, stdout: h.collected.stdout.readFrom(0), stderr: h.collected.stderr.readFrom(0) }
      } finally { processes.delete(key) }
    }
    if (method === 'terminate') { processes.get(key)?.terminate(); return }
    if (method === 'stdin') { processes.get(key)?.stdin?.end(data); return }
    const thread = threads.get(key)
    if (!thread) throw new Error('No such Codex worker')
    switch (method) {
      case 'turn': return { text: await thread.turn(data), pressure: thread.pressure() }
      case 'interrupt': return thread.interrupt()
      case 'compact': return thread.compact()
      case 'dispose': threads.delete(key); return thread.dispose()
      default: throw new Error('Unknown worker operation')
    }
  })
  return {
    request(method, params) {
      return request(method, method === 'open' ? { ...params, workspace: cwd, execMode } : params)
    },
    async close() {
      if (closed) return
      const timer = setTimeout(() => child.kill('SIGKILL'), 7000)
      timer.unref()
      try { await request('close') }
      finally {
        if (child.connected) child.disconnect()
        clearTimeout(timer)
        await end()
      }
    },
  }
}
