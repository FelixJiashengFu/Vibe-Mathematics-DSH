import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdirSync, realpathSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { withProvider } from './provider.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const read = file => JSON.parse(readFileSync(join(root, file), 'utf8'))
const id = 'vibe-math@vibe-math'

test('marketplace, plugin identity and both MCP entries agree', () => {
  const portable = read('plugin.json')
  const overlay = read('.codex-plugin/plugin.json')
  const market = read('.agents/plugins/marketplace.json')
  assert.equal(market.plugins[0].name + '@' + market.name, id)
  for (const field of ['name', 'version', 'description']) {
    assert.equal(portable[field], overlay[field])
    assert.equal(market.plugins[0][field], overlay[field])
  }
  const stdio = read(overlay.mcpServers).mcpServers.vibe_math
  const { type, ...other } = read('mcp.json').mcpServers.vibe_math
  assert.equal(type, 'stdio')
  assert.deepEqual(other, { command: stdio.command, args: stdio.args })
  assert.equal(stdio.cwd, '.')
})

export async function pluginClient(t, env, cwd) {
  const cli = (...args) => JSON.parse(execFileSync('codex', [...args, '--json'], { cwd, env, encoding: 'utf8', timeout: 60000 }))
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

test('installed Codex plugin serves all six presets in a fresh home', { timeout: 120000 }, async t => {
  const { env, dir } = await withProvider(t, () => { throw new Error('Status must not call a model') })
  // Remove the separate negative control from the worker fixture for this test.
  const { writeFileSync } = await import('node:fs')
  const config = join(dir, 'config.toml')
  writeFileSync(config, readFileSync(config, 'utf8').split('[mcp_servers.unrelated]')[0])
  const cwd = join(dir, 'project')
  mkdirSync(cwd)
  const { call, close } = await pluginClient(t, env, cwd)
  const doctor = await call('vibe_doctor', {})
  assert.equal(doctor.presets.length, 6)
  for (const preset of doctor.presets) {
    const workspace = join(cwd, preset)
    mkdirSync(workspace)
    const { session, tools } = await call('vibe_open', { preset, workspace, ...(preset.includes('vmu') && { packs: ['v5r'] }) })
    const prefix = preset.includes('vmu') ? 'vmu' : ['v2', 'v3'].includes(preset) ? 'math' : preset
    const status = await call('vibe_call', { session, tool: 'vibe_' + prefix + '_status' })
    assert.ok(status.ok || status.job, preset)
    assert.ok(tools > 20)
    assert.equal((await call('vibe_events', { session })).workers.started, 0)
    await call('vibe_close', { session })
  }
  await close()
})
