import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdtempSync, rmSync, mkdirSync, existsSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'

async function server(t) {
  const home = mkdtempSync(join(tmpdir(), 'vibe-mcp-'))
  const env = { HOME: home, CODEX_HOME: home, PATH: process.env.PATH }
  const p = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], { cwd: home, env })
  let output = '', id = 0
  const pending = new Map()
  p.stderr.on('data', data => { output += data })
  createInterface({ input: p.stdout }).on('line', line => {
    const msg = JSON.parse(line)
    assert.equal(msg.jsonrpc, '2.0')
    pending.get(msg.id)?.resolve(msg)
    pending.delete(msg.id)
  })
  p.on('close', () => { for (const job of pending.values()) job.reject(new Error(output)) })
  function rpc(method, params, notify) {
    const promise = Promise.withResolvers()
    if (!notify) pending.set(++id, promise)
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params, ...(!notify && { id }) }) + '\n')
    if (!notify) return promise.promise
  }
  const call = async (name, args) => {
    const { result, error } = await rpc('tools/call', { name, arguments: args })
    if (error || result.isError) throw new Error(error?.message || result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
  t.after(async () => {
    if (p.exitCode === null && !p.signalCode) { p.stdin.end(); await once(p, 'close') }
    rmSync(home, { recursive: true, force: true })
  })
  const init = await rpc('initialize', { protocolVersion: '2025-11-25', clientInfo: { name: 'test', version: '1' }, capabilities: {} })
  assert.equal(init.result.protocolVersion, '2025-11-25')
  rpc('notifications/initialized', {}, true)
  return { home, call, rpc, p }
}

test('stdio: isolated parallel kernels, discovery, scoped calls, persistence, bad input and teardown', { timeout: 20000 }, async t => {
  const { home, call, rpc, p } = await server(t)
  const list = await rpc('tools/list')
  assert.ok(list.result.tools.every(tool => tool.description && tool.inputSchema.type === 'object'))
  assert.equal((await rpc('unknown')).error.code, -32601)
  const doctor = await call('vibe_doctor', {})
  assert.equal(doctor.sessions.length, 0)
  assert.equal(doctor.execMode, 'off')
  assert.equal(doctor.presets.length, 6)
  await assert.rejects(call('vibe_open', { preset: 'v2', workspace: home }), /dedicated/)
  const projects = ['one', 'two', 'three'].map(n => join(home, n))
  for (const d of projects) mkdirSync(d)
  const [a, b, c] = await Promise.all(['v3', 'vmu', 'vmu-member'].map((preset, i) =>
    call('vibe_open', { preset, workspace: projects[i], ...(i && { packs: ['v5r'] }) })))
  assert.notEqual(b.session, c.session)
  assert.ok(b.tools > c.tools)
  await assert.rejects(call('vibe_open', { preset: 'v2', workspace: projects[0] }), /busy/i)
  await assert.rejects(call('vibe_call', { session: a.session, tool: 'vibe_v5_report' }), /not available/i)
  await assert.rejects(call('vibe_call', { session: c.session, tool: 'vibe_v5_verdict_final' }), /not available/i)
  await assert.rejects(call('vibe_call', { session: a.session, tool: 'vibe_math_start' }), /budget/i)
  const schema = await call('vibe_catalog', { session: a.session, tool: 'vibe_math_add_problem' })
  assert.ok(schema.parameters.required.includes('description'))
  assert.ok((await call('vibe_catalog', { session: b.session, query: 'lean' })).tools.length)
  assert.match((await call('vibe_catalog', { session: a.session, guidance: true })).instructions, /vibe_math_start/)
  assert.equal((await call('vibe_budget', { session: a.session, turns: 3 })).available, 3)
  await call('vibe_call', { session: a.session, tool: 'vibe_math_new_project', args: { name: 'proof' } })
  await call('vibe_call', { session: a.session, tool: 'vibe_math_add_problem', args: { id: 'q1', description: 'A small proof.' } })
  const status = await call('vibe_command', { session: a.session, line: '/vibe status' })
  assert.match(JSON.stringify(status), /proof/)
  assert.equal((await call('vibe_events', { session: a.session })).workers.started, 0)
  await call('vibe_close', { session: a.session })
  const reopened = await call('vibe_open', { workspace: projects[0], preset: 'v3' })
  assert.equal(reopened.session, a.session)
  const index = await call('vibe_call', { session: reopened.session, tool: 'vibe_math_index' })
  assert.equal(index.project, 'proof')
  assert.equal(index.index.problems, 1)
  const restored = await call('vibe_call', { session: reopened.session, tool: 'vibe_math_status' })
  assert.equal(restored.projectExists, true)
  const problem = readdirSync(projects[0], { recursive: true }).find(p => /q1[.]md$/i.test(p))
  assert.match(readFileSync(join(projects[0], problem), 'utf8'), /A small proof/)
  assert.ok(await call('vibe_call', { session: b.session, tool: 'vibe_vmu_status' }))
  assert.equal((await call('vibe_doctor', {})).sessions.length, 3)
  p.stdin.end()
  await once(p, 'close')
  assert.equal(p.exitCode, 0)
  for (const [i, d] of projects.entries()) assert.equal(existsSync(join(d, i ? 'vmu' : 'VibeMath', '.codex-host.lock')), false)
})
