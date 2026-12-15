// Host storage shared by all classic presets. The workspace belongs to the
// caller. The installed plugin, current process cwd and home are never defaults.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const plugin = fs.realpathSync(fileURLToPath(new URL('..', import.meta.url)))
const protectedParts = new Set(['.git', '.codex', '.agents', '.ssh', '.gnupg'])
function inside(base, p) {
  const rel = path.relative(base, p)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}
function checkParts(p) {
  if (p.split(path.sep).some(x => protectedParts.has(x.toLowerCase()))) throw new Error('protected directory')
}
function exists(p) {
  return fs.lstatSync(p, { throwIfNoEntry: false })
}
function checkTree(p) {
  const s = exists(p)
  if (!s) return
  if (s.isSymbolicLink()) throw new Error('symlink in research data: ' + p)
  if (s.isDirectory()) for (const name of fs.readdirSync(p)) checkTree(path.join(p, name))
}

export function createWorkspace(directory) {
  if (!path.isAbsolute(directory)) throw new Error('workspace must be an absolute path')
  const root = fs.realpathSync(directory)
  if (!fs.statSync(root).isDirectory() || root === path.parse(root).root ||
      root === (process.permission ? path.resolve(os.homedir()) : fs.realpathSync(os.homedir())) || inside(plugin, root)) {
    throw new Error('Choose a dedicated research directory outside the plugin and home root')
  }
  checkParts(root)
  function resolve(name, cwd = root) {
    // macOS commonly supplies /var or /tmp while realpath uses /private.
    const raw = path.resolve(root, cwd, name)
    const p = inside(directory, raw) ? path.join(root, path.relative(directory, raw)) : raw
    if (!inside(root, p)) throw new Error('outside workspace: ' + name)
    const rel = path.relative(root, p)
    checkParts(rel)
    let dir = root
    for (const part of rel.split(path.sep)) {
      dir = path.join(dir, part)
      if (exists(dir)?.isSymbolicLink()) throw new Error('symlink in workspace path: ' + dir)
    }
    return p
  }
  function acquire(preset) {
    const folder = resolve(preset.startsWith('vmu') ? 'vmu' : 'VibeMath')
    fs.mkdirSync(folder, { recursive: true })
    // VMU also uses its own node:fs store alongside the classic host API.
    checkTree(folder)
    const file = resolve('.codex-host.lock', folder)
    const stamp = JSON.stringify({ pid: process.pid, nonce: randomUUID(), preset })
    try {
      fs.writeFileSync(file, stamp, { flag: 'wx', mode: 0o600 })
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
      const busy = new Error('Workspace busy. Close the previous Codex session before reopening.')
      let pid
      try { pid = JSON.parse(fs.readFileSync(file, 'utf8')).pid } catch { throw busy }
      if (!Number.isSafeInteger(pid) || pid <= 0) throw busy
      try { process.kill(pid, 0); throw busy } catch (e) { if (e.code !== 'ESRCH') throw busy }
      // Serialize stale-lock recovery. A second process must never remove
      // the fresh lease that just replaced the stale one.
      const gate = file + '.recover'
      fs.mkdirSync(gate)
      try {
        if (JSON.parse(fs.readFileSync(file, 'utf8')).pid !== pid) throw busy
        fs.unlinkSync(file)
        fs.writeFileSync(file, stamp, { flag: 'wx', mode: 0o600 })
      } finally { fs.rmdirSync(gate) }
    }
    let released = false
    return () => {
      if (released) return
      released = true
      if (exists(resolve(file)) && fs.readFileSync(file, 'utf8') === stamp) fs.unlinkSync(file)
    }
  }
  const target = t => resolve(t.targetKey)
  const type = s => s.isDirectory() ? 'directory' : 'file'
  const files = {
    async resolve(name, options) {
      const p = resolve(name, options?.cwd)
      return { targetKey: p, displayPath: p }
    },
    async stat(t) {
      const s = exists(target(t))
      if (s) return { type: type(s), size: s.size, version: s.mtimeMs + ':' + s.size }
    },
    async readText(t) { return fs.readFileSync(target(t), 'utf8') },
    async listDir(t) {
      return fs.readdirSync(target(t), { withFileTypes: true }).filter(e => !e.isSymbolicLink())
        .map(e => ({ name: e.name, type: type(e) }))
    },
    async writeText(t, text) {
      const file = target(t)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const tmp = file + '.' + randomUUID() + '.tmp'
      try {
        fs.writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' })
        fs.renameSync(tmp, target(t))
      } finally { fs.rmSync(tmp, { force: true }) }
      return { ok: true }
    },
    async deleteFile(t) { fs.rmSync(target(t), { force: true }) },
  }
  return { root, resolve, acquire, fs: files }
}

function collector(stream, max) {
  const limit = Math.min(16 * 1024 * 1024, Math.max(1, Number(max) || 1024 * 1024))
  let seen = 0
  const chunks = []
  stream.on('data', buf => {
    if (seen < limit) chunks.push(buf.subarray(0, limit - seen))
    seen += buf.length
  })
  return { readFrom: offset => ({
    text: Buffer.concat(chunks).subarray(offset).toString('utf8'),
    truncated: seen > limit, droppedBytes: Math.max(0, seen - limit),
  }) }
}

export function executable(command) {
  if (typeof command !== 'string' || !command) return
  const files = path.isAbsolute(command) ? [command] :
    (process.env.PATH || '').split(path.delimiter).filter(dir => path.isAbsolute(dir)).map(dir => path.join(dir, command))
  if (!path.isAbsolute(command) && path.basename(command) !== command) return
  for (const f of files) {
    for (const suffix of process.platform === 'win32' ? ['', '.exe', '.com'] : ['']) {
      try {
        fs.accessSync(f + suffix, fs.constants.X_OK)
        if (fs.statSync(f + suffix).isFile()) return f + suffix
      } catch { /* continue searching PATH */ }
    }
  }
}

// External compilers and math_computation can run arbitrary code. Only the
// operator's environment can enable them. An MCP argument cannot opt in.
export function createSubprocess(workspace, mode = 'off') {
  if (mode === 'off') return
  if (!['trusted', 'sandbox'].includes(mode)) throw new Error('Unknown VIBE_MATH_EXEC mode')
  const active = new Set()
  let closed = false
  function run({ argv, cwd, stdio = {}, graceMs }) {
    if (closed) throw new Error('Host is closed')
    if (!Array.isArray(argv) || !argv.length || argv.some(v => typeof v !== 'string')) throw new Error('Invalid argv')
    const directory = workspace.resolve(cwd || '.')
    const binary = executable(argv[0])
    if (!binary) throw Object.assign(new Error('Executable not found: ' + argv[0]), { code: 'ENOENT' })
    const command = mode === 'sandbox'
      ? [executable('codex'), 'sandbox', '-c', 'sandbox_mode="workspace-write"', '-c',
          'sandbox_workspace_write.network_access=false', '-C', directory, '--', binary, ...argv.slice(1)]
      : [binary, ...argv.slice(1)]
    if (!command[0]) throw new Error('codex sandbox is unavailable')
    const env = {}
    for (const key of ['HOME', 'PATH', 'LANG', 'LC_ALL', 'TMPDIR', 'TMP', 'TEMP', 'SystemRoot', 'USERPROFILE',
      'LEAN_PATH', 'ELAN_HOME', 'TEXINPUTS', 'VIRTUAL_ENV']) {
      if (process.env[key]) env[key] = process.env[key]
    }
    const group = process.platform !== 'win32'
    const child = spawn(command[0], command.slice(1), {
      cwd: directory, env, windowsHide: true, detached: group,
      stdio: [stdio.stdin === 'pipe' ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    })
    const collected = { stdout: collector(child.stdout, stdio.stdout?.maxBytes), stderr: collector(child.stderr, stdio.stderr?.maxBytes) }
    child.stdin?.on('error', () => {}) // early exit before stdin was consumed
    let killTimer, stopped = false
    const send = signal => {
      if (!child.pid) return
      try { group ? process.kill(-child.pid, signal) : child.kill(signal) } catch { /* already gone */ }
    }
    const terminate = () => {
      if (stopped) return
      stopped = true
      send('SIGTERM')
      killTimer = setTimeout(() => send('SIGKILL'), 750)
      killTimer.unref()
    }
    active.add(terminate)
    const timer = setTimeout(terminate, Math.min(2147483647, Math.max(1000, Number(graceMs) || 120000)))
    const done = new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('close', (exitCode, signal) => {
        stopped = true
        clearTimeout(timer)
        clearTimeout(killTimer)
        active.delete(terminate)
        resolve({ exitCode, signal })
      })
    })
    return { done, collected, terminate, stdin: child.stdin }
  }
  return { resolveExecutable: executable, spawn: run, close() { closed = true; for (const stop of active) stop() } }
}

// V2–V4 issue mkdir/rm through the old shell service. Accept just the exact
// quoted paths produced by their shQuote/psQuote helpers. Never evaluate text.
export function hostProcesses(ws, sub, classic) {
  const denied = () => { throw new Error('Process execution disabled by VIBE_MATH_EXEC') }
  const fallback = sub || { resolveExecutable: () => undefined, spawn: denied }
  if (!classic) return fallback
  return {
    resolveExecutable: fallback.resolveExecutable,
    spawn(spec) {
      const { argv } = spec
      const posix = argv.length === 3 && argv[0] === '/bin/sh' && argv[1] === '-c'
      const windows = argv.length === 5 && argv.slice(0, 4).join(' ') === 'powershell -NoProfile -NonInteractive -Command'
      if (!posix && !windows) return fallback.spawn(spec)
      const script = argv.at(-1)
      const forms = posix ? [
        ['mkdir -p ', '', true], ['rm -f ', '', false],
      ] : [
        ['New-Item -Force -ItemType Directory -Path ', ' | Out-Null', true],
        ['Remove-Item -Force -LiteralPath ', ' -ErrorAction SilentlyContinue', false],
        ['Remove-Item -LiteralPath ', ' -Force -ErrorAction SilentlyContinue', false],
        ['Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath ', '', false],
      ]
      const form = forms.find(([prefix, suffix]) => script.startsWith(prefix) && script.endsWith(suffix))
      if (!form) return fallback.spawn(spec)
      const [prefix, suffix, mkdir] = form
      const list = script.slice(prefix.length, script.length - suffix.length)
      if (!list.startsWith("'") || !list.endsWith("'")) return denied()
      const escape = posix ? "'\\''" : "''"
      const paths = list.slice(1, -1).split(posix ? "' '" : "','").map(raw => {
        const file = raw.replaceAll(escape, "'")
        if (file.replaceAll("'", escape) !== raw || !path.isAbsolute(file)) return denied()
        const p = ws.resolve(file)
        if (!inside(ws.resolve('VibeMath'), p) || path.basename(p) === '.codex-host.lock') return denied()
        return p
      })
      for (const p of paths) {
        if (mkdir) fs.mkdirSync(p, { recursive: true })
        else fs.rmSync(p, { force: true })
      }
      return { done: Promise.resolve({ exitCode: 0, signal: null }), terminate() {} }
    },
  }
}
