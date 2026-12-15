import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'

const root = fileURLToPath(new URL('../..', import.meta.url))
const id = 'vibe-math@vibe-math'

export async function pluginClient(t, env, cwd) {
  const cli = (...args) => {
    const installEnv = { ...env }
    if (process.env.VIBE_MATH_TEST_MARKET && args[1] === 'marketplace') {
      // Optional verification of a published branch needs just the git fetch.
      installEnv.GIT_ALLOW_PROTOCOL = 'https'
      delete installEnv.HTTP_PROXY
      delete installEnv.HTTPS_PROXY
    }
    return JSON.parse(execFileSync('codex', [...args, '--json'], { cwd, env: installEnv, encoding: 'utf8', timeout: 60000 }))
  }
  cli('plugin', 'marketplace', 'add', process.env.VIBE_MATH_TEST_MARKET || root)
  assert.equal(cli('plugin', 'add', id).pluginId, id)
  const found = cli('mcp', 'get', 'vibe_math')
  assert.equal(found.enabled, true)
  assert.ok(realpathSync(found.transport.cwd).includes('vibe-math'))
  const p = spawn('codex', ['app-server', '--stdio', '--disable', 'apps'], { cwd, env, stdio: 'pipe' })
  const pending = new Map()
  let seq = 0
  function request(method, params, notify = false) {
    const job = Promise.withResolvers()
    if (!notify) pending.set(++seq, job)
    p.stdin.write(JSON.stringify({ method, params, ...(!notify && { id: seq }) }) + '\n')
    if (!notify) return job.promise
  }
  p.stderr.on('data', b => { if (process.env.VIBE_MATH_DEBUG === '1') process.stderr.write(b) })
  createInterface({ input: p.stdout }).on('line', line => {
    const { id, result, error } = JSON.parse(line)
    if (!pending.has(id)) return
    if (error) pending.get(id).reject(new Error(error.message))
    else pending.get(id).resolve(result)
    pending.delete(id)
  })
  p.on('close', () => { for (const job of pending.values()) job.reject(new Error('Codex closed')) })
  const close = async () => {
    if (p.exitCode !== null || p.signalCode) return
    p.stdin.end()
    const stop = setTimeout(() => p.kill(), 6000)
    await once(p, 'close')
    clearTimeout(stop)
  }
  t.after(close)
  await request('initialize', { clientInfo: { name: 'vibe_math_integration', version: '1.0.0' }, capabilities: { experimentalApi: true } })
  request('initialized', {}, true)
  const { thread } = await request('thread/start', { cwd, ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only' })
  const { data } = await request('skills/list', { cwds: [cwd], forceReload: true })
  const skills = data.flatMap(d => d.skills).filter(s => s.pluginId === id && s.enabled)
  assert.ok(skills.some(s => s.name.endsWith('vibe-math')), 'Skill was not loaded: ' + JSON.stringify(skills))
  const servers = await request('mcpServerStatus/list', { detail: 'full' })
  const server = servers.data.find(s => s.name === 'vibe_math')
  assert.ok(server && Object.hasOwn(server.tools, 'vibe_open'), JSON.stringify(server?.toolsError))
  const call = async (tool, args) => {
    const result = await request('mcpServer/tool/call', { threadId: thread.id, server: 'vibe_math', tool, arguments: args })
    assert.ok(!result.isError, JSON.stringify(result.content).slice(0, 350))
    return JSON.parse(result.content[0].text)
  }
  return { call, close }
}

// Real tool results may span several transport pages. Never resend a write
// to find out whether a long-running operation completed.
export async function invoke(call, session, tool, args = {}) {
  let value = await call('vibe_call', { session, tool, args })
  while (value.pending) value = await call('vibe_result', { session, job: value.job })
  if (!value.job || typeof value.text !== 'string') return value
  let text = value.text
  while (value.next != null) {
    value = await call('vibe_result', { session, job: value.job, offset: value.next })
    text += value.text
  }
  return JSON.parse(text)
}
