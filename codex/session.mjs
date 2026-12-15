import { fork } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { delimiter, isAbsolute } from 'node:path'
import { createWorkspace, executable } from './workspace.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
export const execMode = process.env.VIBE_MATH_EXEC || 'off'
export const codexPath = process.env.VIBE_MATH_CODEX || executable('codex')

// The child may read shipped code and the chosen workspace. Only the
// workspace is writable. The operator can enable command execution separately.
export function runtime(workspace, onExit) {
  const { root: cwd } = createWorkspace(workspace)
  const reads = new Set([root, cwd])
  if (execMode !== 'off') {
    for (const dir of (process.env.PATH || '').split(delimiter)) if (isAbsolute(dir)) reads.add(dir)
  }
  const child = fork(new URL('runtime.mjs', import.meta.url), [], {
    cwd, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, VIBE_MATH_CODEX: codexPath || 'codex' },
    execArgv: ['--permission', '--allow-child-process', ...[...reads].map(p => '--allow-fs-read=' + p),
      '--allow-fs-write=' + cwd],
  })
  let seq = 0, closed = false
  const pending = new Map()
  // Framework logs must not enter the parent's JSON-RPC channel.
  child.stdout.resume()
  child.stderr.on('data', chunk => {
    if (process.env.VIBE_MATH_DEBUG === '1') process.stderr.write(chunk)
  })
  function end(error) {
    if (closed) return
    closed = true
    for (const op of pending.values()) op.reject(error)
    pending.clear()
    onExit()
  }
  child.once('error', end)
  child.once('exit', code => end(new Error('Research host exited (' + code + '). Check the Node version or set VIBE_MATH_DEBUG=1.')))
  child.on('message', ({ id, error, value }) => {
    const op = pending.get(id)
    if (!op) return
    pending.delete(id)
    if (error) op.reject(new Error(error))
    else op.resolve(value)
  })
  function request(method, params) {
    if (closed) return Promise.reject(new Error('Research host closed'))
    const id = ++seq
    const op = Promise.withResolvers()
    pending.set(id, op)
    child.send({ id, method, params: method === 'open' ? { ...params, workspace: cwd } : params }, err => { if (err) { pending.delete(id); op.reject(err) } })
    return op.promise
  }
  return {
    request,
    async close() {
      if (closed) return
      const timer = setTimeout(() => child.kill('SIGKILL'), 7000)
      timer.unref()
      try { await request('close', {}) }
      finally { if (child.connected) child.disconnect(); clearTimeout(timer) }
    },
  }
}
