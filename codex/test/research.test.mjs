import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pluginClient, invoke } from './plugin-client.mjs'
import { withProvider } from './provider.mjs'

const problem = 'Prove that 1 + 1 = 2 in the natural numbers.'
const proof = 'By definition, 1 + succ(0) = succ(1 + 0) = succ(1) = 2.'
const fence = String.fromCharCode(96).repeat(3)
const receipt = data => fence + 'json\n' + JSON.stringify(data) + '\n' + fence
function solution(request) {
  const text = request.input.findLast(i => i.role === 'user').content[0].text
  if (text.startsWith('You are the SCHEDULING PLANNER')) {
    const action = text.includes('"rId": "r-q1-s0"') ? { role: 'verifier', target: 'r-q1-s0' }
      : text.includes('"d1"') ? { role: 'solver', target: 'q1', direction: 'd1' }
      : { role: 'explorer', target: 'q1' }
    return receipt({ summary: 'Check by reduction', plan: [{ action: 'spawn', ...action, reason: 'Use addition' }] })
  }
  if (text.startsWith('You are a research mathematician')) {
    return receipt({ directions: [{ id: 'd1', title: 'Reduction', method: 'Use recursive addition.', core_assumption: 'Nat', feasibility: 0.9 }] })
  }
  if (text.startsWith('You are a dedicated solver')) {
    return receipt({ status: 'success', solution: proof, solution_probability: 0.99, lemmas: [], survival_probability: 0.9 })
  }
  if (/^You are (a STRICT peer reviewer|one reviewer in a DEBATE)/.test(text)) {
    return receipt({ Result: 1, Reason: proof })
  }
  return receipt({ say: proof, insight: proof, solved: false })
}

test('classic schedulers settle once and V4 preserves both residents', { timeout: 120000 }, async t => {
  const { dir, env } = await withProvider(t, solution)
  const project = join(dir, 'classic')
  mkdirSync(project)
  const { call, close } = await pluginClient(t, env, project)
  for (const preset of ['v2', 'v3', 'v4']) {
    const workspace = join(project, preset)
    mkdirSync(workspace)
    const { session } = await call('vibe_open', { workspace, preset, maxTurns: 24, parallel: 3 })
    const act = (name, args) => invoke(call, session, 'vibe_' + (preset === 'v4' ? 'v4_' : 'math_') + name, args)
    if (preset === 'v4') {
      await act('configure', { project: 'demo', problem })
      await act('start', { residentCount: 2 })
    } else {
      await act('new_project', { name: 'demo' })
      await act('set_params', { finalPaper: false, tickIntervalMs: 400, verifierCount: 3, debateMaxRounds: 1,
        maxParallelThreshold: 6, ...(preset === 'v3' && { planMinIntervalMs: 1 }) })
      await act('add_problem', { id: 'q1', description: problem })
      await act('start')
    }
    let status
    for (let i = 0; i < 70; i++) {
      await delay(300)
      status = await act('status')
      if (preset === 'v4' ? status.phase === 'active' : !status.running && status.problems.solved === 1) break
    }
    const { workers } = await call('vibe_events', { session })
    assert.ok(workers.started > 0 && workers.started < 24, JSON.stringify(workers).slice(0, 200))
    if (preset === 'v4') {
      assert.equal(status.residentCount, 2)
      assert.equal(status.phase, 'active')
      await act('pause')
    } else {
      assert.equal(status.running, false, JSON.stringify(status.recentActivity).slice(-500))
      assert.equal(status.problems.solved, 1)
      assert.equal(status.recentActivity.filter(row => row.detail.includes('fully verified')).length, 1)
      assert.equal(status.stateWriteFailures.count, 0)
    }
    await call('vibe_close', { session })
  }
  await close()
})

test('v5r dispatches seats and returns a reply from the same Codex thread on round three', { timeout: 60000 }, async t => {
  const requests = []
  const { dir, env } = await withProvider(t, req => {
    requests.push(req)
    return receipt({ say: proof, solved: false })
  })
  const workspace = join(dir, 'vmu')
  mkdirSync(workspace)
  const { call, close } = await pluginClient(t, env, workspace)
  const options = { preset: 'vmu', packs: ['v5r'], workspace, maxTurns: 3, settings: { 'vmu.turn.objective': problem } }
  const { session } = await call('vibe_open', options)
  const act = (tool, args) => invoke(call, session, tool, args)
  await act('vibe_v5_configure', { project: 'demo', problem })
  await act('vibe_v5_start', { researcherCount: 1, academician: true })
  const rounds = []
  for (let i = 0; i < 3; i++) rounds.push(await act('vibe_vmu_turn', { op: 'step' }))
  assert.equal(requests.length, 3)
  for (const req of requests) {
    const names = req.tools.map(t => t.name || t.type)
    assert.ok(!names.includes('vibe_v5_verdict_final') && !names.includes('vibe_vmu_turn'))
  }
  assert.deepEqual(rounds.map(r => r.deliveryPath), ['activation', 'activation', 'continuation'])
  assert.equal(rounds[2].continuation.applied, true)
  assert.equal(rounds[0].childSessionId, rounds[2].childSessionId)
  assert.notEqual(rounds[0].childSessionId, rounds[1].childSessionId)
  await act('vibe_v5_pause')
  await call('vibe_close', { session })
  const restored = await call('vibe_open', options)
  assert.equal(restored.session, session)
  assert.equal((await act('vibe_v5_report')).counts.roster, 2)
  assert.equal(requests.length, 3)
  const ctrl = await act('vibe_vmu_control', { action: 'status' })
  assert.ok(['running', 'paused'].includes(ctrl.state))
  if (ctrl.state === 'paused') await act('vibe_v5_resume', { reason: 'Cold restart' })
  const next = await act('vibe_vmu_turn', { op: 'step' })
  assert.equal(next.turnDelivered, true)
  assert.equal(requests.length, 4)
  assert.match(JSON.stringify(requests[3].input), /1 \+ 1 = 2/)
  await act('vibe_v5_pause')
  await call('vibe_close', { session })
  await close()
})

test('operator-enabled computation and optional real Lean check use the installed MCP host', { timeout: 120000 }, async t => {
  const { dir, env } = await withProvider(t, () => { throw new Error('No worker expected') })
  env.VIBE_MATH_EXEC = process.env.VIBE_TEST_EXEC || 'trusted'
  const workspace = join(dir, 'calculation')
  mkdirSync(workspace)
  const { call, close } = await pluginClient(t, env, workspace)
  const { session } = await call('vibe_open', { workspace, preset: 'v3' })
  const act = (name, args) => invoke(call, session, name, args)
  await act('vibe_math_new_project', { name: 'demo' })
  await act('vibe_math_set_params', { mathComputation: 'on', formalVerify: 'encourage', leanAsync: false })
  const run = await act('math_computation', { op: 'run', engine: 'python', mode: 'code', code: 'print(sum(range(100)))' })
  assert.equal(run.stdout.trim(), '4950')
  if (process.env.VIBE_TEST_LEAN === '1') {
    const formal = join(workspace, 'VibeMath', 'Projects', 'demo', 'Formal')
    mkdirSync(formal, { recursive: true })
    writeFileSync(join(formal, 'proof.lean'), 'example : (1 : Nat) + 1 = 2 := rfl\n')
    const r = await act('vibe_math_lean_run', { file: 'Formal/proof.lean' })
    assert.equal(r.exitCode, 0, JSON.stringify(r))
    assert.match(readFileSync(join(formal, 'proof.lean'), 'utf8'), /rfl/)
  }
  await call('vibe_close', { session })
  await close()
})
