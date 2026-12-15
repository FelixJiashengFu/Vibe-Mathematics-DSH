import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pluginClient } from './plugin-client.mjs'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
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

test('installed Codex plugin serves all six presets in a fresh home', { timeout: 120000 }, async t => {
  const { env, dir } = await withProvider(t, () => { throw new Error('Status must not call a model') })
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

test('installed V5 starts real Codex workers without loading the plugin recursively', { timeout: 60000 }, async t => {
  const requests = []
  const { env, dir } = await withProvider(t, request => {
    requests.push(request)
    if (requests.length === 1) return {
      type: 'function_call', name: 'vibe_v5_task_list', id: 'fc_task', call_id: 'list_task', status: 'completed', arguments: '{}',
    }
    return JSON.stringify({ say: 'Checked the base case.', solved: false, contextPct: 1 })
  })
  const cwd = join(dir, 'project')
  mkdirSync(cwd)
  const { call, close } = await pluginClient(t, env, cwd)
  const { session } = await call('vibe_open', { preset: 'v5', workspace: cwd, maxTurns: 2, parallel: 2 })
  const act = (tool, args) => call('vibe_call', { session, tool, args })
  await act('vibe_v5_configure', { problem: 'Prove 1+1=2.', project: 'demo', params: { finalPaper: false } })
  const started = await act('vibe_v5_start', { researcherCount: 1, academician: true })
  assert.equal(started.ok, true)
  let cursor = 0
  const events = []
  for (let i = 0; i < 15; ++i) {
    const update = await call('vibe_events', { session, after: cursor, waitMs: 1200 })
    events.push(...update.events)
    cursor = update.cursor
    if (events.filter(e => e.kind === 'end').length >= 2) break
  }
  assert.equal(requests.length, 3, JSON.stringify(events).slice(-500))
  const returned = requests.flatMap(req => req.input).find(item => item.type === 'function_call_output' && item.call_id === 'list_task')
  assert.match(JSON.stringify(returned?.output), /tasks/)
  for (const req of requests) {
    const names = req.tools.map(t => t.name || t.type)
    assert.ok(names.includes('vibe_v5_feedback'))
    assert.ok(!names.some(name => name.includes('vibe_open') || name.includes('vibe_v5_start')))
  }
  assert.equal(new Set(events.filter(e => e.kind === 'thread').map(e => e.threadId)).size, 2)
  assert.equal(events.filter(e => e.stopReason === 'completed').length, 2)
  await act('vibe_v5_pause', {})
  await call('vibe_close', { session })
  await close()
})

test('the documented skill mention injects the office workflow into a real Codex turn', { timeout: 60000 }, async t => {
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const requests = []
  const { env, dir } = await withProvider(t, request => {
    requests.push(request)
    if (requests.length === 1) return {
      type: 'function_call', namespace: 'mcp__vibe_math', name: 'vibe_doctor',
      arguments: '{}', id: 'fc_doctor', call_id: 'doctor', status: 'completed',
    }
    return 'Ready'
  })
  const cwd = join(dir, 'trigger')
  mkdirSync(cwd)
  const { close } = await pluginClient(t, env, cwd)
  await close()
  // This CLI fixture cannot display approval prompts. Give only the doctor
  // permission in its disposable home. Never touch the operator's configuration.
  const { appendFileSync } = await import('node:fs')
  appendFileSync(join(dir, 'config.toml'),
    '\n[plugins."vibe-math@vibe-math".mcp_servers.vibe_math.tools.vibe_doctor]\napproval_mode = "approve"\n')
  const mention = readFileSync(join(root, 'skills/vibe-math/agents/openai.yaml'), 'utf8').match(/\$[\w-]+:[\w-]+/)[0]
  const reply = promisify(execFile)('codex', ['--disable', 'apps', 'exec', '--skip-git-repo-check',
    '--ephemeral', '--sandbox', 'read-only', mention + ' inspect the active project.'], { env, cwd, timeout: 30000 })
  reply.child.stdin.end()
  await reply
  assert.equal(requests.length, 2)
  const doctor = requests[1].input.find(m => m.type === 'function_call_output' && m.call_id === 'doctor')
  assert.match(JSON.stringify(doctor?.output), /vmu-member/)
  const body = requests.flatMap(request => request.input).flatMap(m => Array.isArray(m.content) ? m.content : [])
  assert.ok(body.some(c => c.text?.includes('<name>' + mention.slice(1) + '</name>') &&
    c.text.includes('vibe_doctor') && c.text.includes('vibe_catalog') && c.text.includes('vibe_events')))
})
