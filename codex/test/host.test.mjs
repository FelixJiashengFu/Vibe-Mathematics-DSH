import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHost } from '../host.mjs'
import { MEMBER_SAFE_TOOLS } from '../../vibe-math-vmu/packs/v5r/member-scope.js'

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'vibe-host-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
for (const [preset, prefix, min] of [
  ['v2', 'vibe_math', 28], ['v3', 'vibe_math', 36], ['v4', 'vibe_v4', 35], ['v5', 'vibe_v5', 41],
  ['vmu', 'vibe_vmu', 100], ['vmu-member', 'vibe_vmu', 10],
]) {
  test(preset + ' mounts the actual tools with their schemas and storage', async t => {
    const workspace = scratch(t)
    const options = { workspace, preset, ...(preset.startsWith('vmu') && { packs: ['v5r'] }) }
    const host = await createHost(options)
    t.after(() => host.close())
    const tools = host.catalog()
    assert.ok(tools.length >= min, tools.length)
    assert.ok(tools.every(t => t.parameters.type === 'object' && t.name && t.description))
    assert.ok(tools.some(t => t.name === 'math_computation'))
    const status = await host.call(prefix + '_status')
    assert.ok(status && status.ok !== false, JSON.stringify(status)?.slice(0, 250))
    assert.equal(host.events().workers.started, 0)
    if (preset === 'vmu-member') {
      assert.ok(tools.some(t => t.name === 'vibe_v5_feedback'))
      assert.ok(tools.every(t => !t.name.startsWith('vibe_v5_') || MEMBER_SAFE_TOOLS.includes(t.name)))
      await assert.rejects(host.call('vibe_v5_verdict_final'), /not available/i)
      await assert.rejects(host.call('vibe_vmu_turn'), /not available/i)
    } else if (preset === 'vmu') {
      assert.ok(tools.some(t => t.name === 'vibe_v5_verdict_final'))
      assert.ok(tools.some(t => t.name === 'vibe_vmu_turn'))
      assert.deepEqual(host.describe().packs, ['v5r'])
      for (const tool of ['vibe_vmu_set', 'vibe_v5_set', 'vibe_vmu_control']) {
        await assert.rejects(host.call(tool, { key: 'vmu.paths.followSymlinks', value: true }), /Reserved VMU/)
      }
      await assert.rejects(host.call('vibe_v5_configure', { params: { 'vmu.safety.pathPolicy': 'any' } }), /Reserved VMU/)
    } else {
      assert.ok(tools.some(t => t.name === prefix + '_lean_run'))
      assert.ok(tools.some(t => t.name === prefix + '_resume'))
      const cmd = host.describe().commands[0].name
      assert.ok(await host.command('/' + cmd + ' status'))
      assert.equal(host.describe().commands.length, 1)
      if (prefix === 'vibe_math') {
        await host.call('vibe_math_new_project', { name: 'Diophantine' })
        const receipt = await host.call('vibe_math_add_problem', { id: 'Q1', description: 'Prove 1+1=2.' })
        assert.notEqual(receipt.ok, false, JSON.stringify(receipt))
      } else {
        const receipt = await host.call(prefix + '_configure', { project: 'Diophantine', problem: 'Prove 1+1=2.' })
        assert.notEqual(receipt.ok, false, JSON.stringify(receipt))
      }
      assert.ok(readdirSync(workspace, { recursive: true }).some(n => n.toLowerCase().includes('diophantine')))
      await assert.rejects(host.call(prefix + '_start'), /budget/i)
      await assert.rejects(host.command('/' + cmd + ' start'), /budget/i)
    }
    await host.close()
    const again = await createHost(options)
    t.after(() => again.close())
    assert.equal(again.describe().session, host.describe().session)
    assert.ok(await again.call(prefix + '_status'))
    await again.close()
  })
}

test('worker roles, event delivery, continuation, cancellation, ownership and turn budgets', async t => {
  const workspace = scratch(t)
  const calls = []
  const client = {
    async start(spec) {
      calls.push(spec)
      return { id: 'thread', turn: async text => JSON.stringify({ result: text }), interrupt() {}, dispose() {} }
    },
    async close() {},
  }
  const host = await createHost({ workspace, preset: 'v5', maxTurns: 2 }, { client })
  t.after(() => host.close())
  const { root, ctx } = host
  const unsub = ctx.on('agent/created', ({ agent }) => agent.ctx.tools.restrict({ allow: ['read', 'math_computation'], deny: ['math_computation'] }))
  const h = await ctx.subagents.startActivation({ parent: root, label: 'test', prompt: [{ text: 'first' }] })
  assert.deepEqual(calls[0].tools.map(t => t.name), ['read'])
  assert.match((await h.result).output[0].text, /first/)
  const first = await ctx.get('sessionQuery').observeSession(h.childId)
  assert.ok(first.events.some(e => e.type === 'turn/end'))
  await assert.rejects(ctx.subagents.sendMessage({ id: 'impostor' }, h.childId, [{ text: 'stop' }]), /parent/i)
  await ctx.subagents.prompt({ parentSessionId: root.id, childSessionId: h.childId, content: [{ text: 'next' }] })
  await ctx.agents.get(h.childId).whenIdle()
  assert.equal(calls.length, 1)
  assert.equal(host.events().workers.started, 2)
  const second = await ctx.get('sessionQuery').observeSession(h.childId)
  assert.match(JSON.stringify(second.events.filter(e => e.seq > first.cursor)), /next/)
  await assert.rejects(ctx.subagents.sendMessage(root, h.childId, [{ text: 'extra' }]), /budget/i)
  await h.dispose()
  assert.equal(ctx.subagents.listChildren(root.id).length, 0)
  unsub()
  await host.close()
})

test('unknown packs and unsafe settings are refused before mounting', async t => {
  const workspace = scratch(t)
  for (const packs of [['../escape'], ['unknown']]) {
    await assert.rejects(createHost({ preset: 'vmu', workspace, packs }), /pack/i)
  }
  await assert.rejects(createHost({ preset: 'vmu', workspace, settings: { 'vmu.paths.followSymlinks': true } }), /reserved/i)
  await assert.rejects(createHost({ preset: 'vmu', workspace, settings: { 'vmu.safety.pathPolicy': 'any' } }), /reserved/i)
  await assert.rejects(createHost({ preset: '../escape', workspace }), /preset/i)
})

test('a fast vote cannot settle while the next reviewer is still being admitted', async t => {
  const workspace = scratch(t)
  let admitting = false
  const blocked = Promise.withResolvers()
  const secondEntered = Promise.withResolvers()
  let n = 0
  const client = {
    async start() {
      if (++n === 2) {
        admitting = true
        secondEntered.resolve()
        await blocked.promise
        admitting = false
      }
      return { turn: async () => '{"Result":1}', dispose() {}, interrupt() {} }
    },
    close() {},
  }
  const host = await createHost({ workspace, preset: 'v2', maxTurns: 2 }, { client })
  t.after(() => host.close())
  const early = []
  host.ctx.on('subagent/end', info => { if (admitting) early.push(info.id) })
  const start = () => host.ctx.subagents.startActivation({ parent: host.root, label: 'reviewer', prompt: [{ text: 'Check' }] })
  const a = await start()
  const other = start()
  await secondEntered.promise
  await new Promise(resolve => setImmediate(resolve))
  blocked.resolve()
  const b = await other
  await Promise.all([a.result, b.result])
  assert.deepEqual(early, [])
  await host.close()
})

test('the first status after reopening loads the saved project without dispatching or rewriting its records', async t => {
  const { readFileSync, statSync } = await import('node:fs')
  for (const preset of ['v3', 'v4', 'v5']) {
    const workspace = scratch(t)
    const options = { workspace, preset, session: 'resume' }
    const initial = await createHost(options)
    t.after(() => initial.close())
    const project = 'cold-project'
    const problem = 'Keep the proof across a restart'
    const prefix = preset === 'v3' ? 'vibe_math' : 'vibe_' + preset
    if (preset === 'v3') {
      await initial.call('vibe_math_new_project', { name: project })
      await initial.call('vibe_math_add_problem', { id: 'p1', description: problem })
    } else {
      const saved = await initial.call(prefix + '_configure', { project, problem, ...(preset === 'v5' && { institute: 'algebra' }) })
      assert.equal(saved.ok, true)
    }
    await initial.close()
    const snapshot = () => readdirSync(workspace, { recursive: true }).filter(name => {
      const file = join(workspace, name)
      return statSync(file).isFile() && !name.endsWith('.lock')
    }).sort().map(name => [name, readFileSync(join(workspace, name), 'utf8')])
    const files = snapshot()
    const reopened = await createHost(options)
    try {
      const next = await reopened.call(prefix + '_status')
      assert.equal(next.project, project)
      if (preset === 'v3') assert.equal(next.problems.total, 1)
      if (preset === 'v5') assert.equal(next.institute, 'algebra')
      assert.equal(next.running, false)
      assert.equal(reopened.events().workers.started, 0)
    } finally { await reopened.close() }
    assert.deepEqual(snapshot(), files)
  }
})

test('V5 first configure reports the same verification and paper settings as the saved state', async t => {
  const workspace = scratch(t)
  const host = await createHost({ workspace, preset: 'v5' })
  const params = { leanAsync: false, formalVerify: 'encourage', finalPaper: false }
  try {
    const cfg = await host.call('vibe_v5_configure', { project: 'fresh', institute: 'evaluation', problem: '1+1', params })
    const status = await host.call('vibe_v5_status')
    for (const [key, value] of Object.entries(params)) {
      assert.equal(cfg.params[key], value, key)
      assert.equal(status.params[key], value, key)
    }
  } finally { await host.close() }
})

test('failed exit flush is reported while the workspace lease is still released', async t => {
  const workspace = scratch(t)
  const options = { preset: 'vmu', workspace }
  const host = await createHost(options)
  host.ctx.effect(() => async () => ({ exitFlush: { ok: false, code: 'STORE_FAILED' } }))
  await assert.rejects(host.close(), /STORE_FAILED/)
  const reopened = await createHost(options)
  await reopened.close()
})
