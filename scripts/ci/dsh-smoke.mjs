// Usage: node scripts/ci/dsh-smoke.mjs <path to @deepseek-ai/dsh> <packed plugin.tgz>
// Requires pnpm on PATH. Installs only inside a disposable profile. All model replies are local.
import assert from 'node:assert/strict'
import { createHost } from '../../codex/host.mjs'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const host = resolve(process.argv[2])
const tarball = resolve(process.argv[3])
const fromHost = createRequire(join(host, 'package.json'))
const load = name => import(pathToFileURL(fromHost.resolve('@deepseek-ai/dsh-' + name)))
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const release = read(join(host, 'package.json')).version
const original = process.cwd()
const home = mkdtempSync(join(tmpdir(), 'vibe-math-smoke-'))
const profile = 'web'
const bundle = 'dsh-vibe-math'
const expected = ['v2', 'v3', 'v4', 'v5', 'vmu', 'vmu-member'].map(v => 'vibe-math-' + v)

for (const k of Object.keys(process.env)) {
  if (/API_?KEY|^DSH_|^OPENAI_|^DEEPSEEK_|^ANTHROPIC_|AUTH_TOKEN|CREDENTIAL|MODEL_PROVIDER|^LLM_/i.test(k)) delete process.env[k]
}
process.env.DSH_HOME = home
process.env.DSH_TELEMETRY_DISABLED = '1'
process.chdir(home)
try {
  execFileSync(process.execPath, [join(host, 'lib/bin.js'), 'plugin', '--profile', profile, 'add', tarball],
    { stdio: 'inherit', timeout: 120000 })
  const dir = join(home, 'profiles', profile)
  assert.ok(read(join(dir, 'package.json')).dsh.profile.bundles.includes(bundle))
  const plugin = read(join(dir, 'node_modules', bundle, 'package.json'))
  const { evaluatePluginCompatibility, loadLayeredEnv } = await load('app-boot')
  assert.equal(evaluatePluginCompatibility(plugin), undefined)
  assert.ok(evaluatePluginCompatibility(plugin, {}, '0.4.0-rc.1'))
  console.log('Testing', bundle, plugin.version, 'on DSH', release)

  globalThis.fetch = async () => { throw new Error('External fetch disabled in smoke test') }
  const { runProfile } = await import(pathToFileURL(join(host, 'lib/profile-boot.js')))
  const { LlmAdapter, createUserMessage } = await load('llm')
  const streams = []
  class Offline extends LlmAdapter {
    async *stream(options) {
      streams.push(options.tools.map(tool => tool.name))
      const text = 'OK'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  const { ctx } = await runProfile({
    profile, environment: loadLayeredEnv('dsh'), patchFiles: [], args: ['--port', '0', '--no-open'],
  })
  try {
    await ctx.loader.await()
    const errors = []
    ctx.on('agent/error', ({ error }) => errors.push(String(error)))
    ctx.llm.registerAdapter(['offline'], new Offline())
    const registry = ctx.get('agentPresets')
    const rows = (await registry.list()).filter(r => r.id.startsWith('vibe-math-'))
    assert.deepEqual(rows.map(r => r.id), expected)
    for (const { id, broken } of rows) {
      assert.equal(broken, undefined, id + ' failed to mount: ' + broken)
      const handle = await ctx.agents.create({
        sessionId: randomUUID(), meta: { cwd: home, agentPreset: id },
        agentOptions: { provider: 'offline', model: 'smoke' },
        setup: async child => { await registry.mount(child, id) },
      })
      try {
        const { agent } = handle
        const before = streams.length
        agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Reply OK.' }], source: { kind: 'user' } }))
        await agent.whenIdle()
        assert.deepEqual(errors, [])
        assert.equal(streams.length, before + 1, id + ' did not reach the offline model')
        const names = streams[before]
        const prefix = id.includes('vmu') ? 'vibe_vmu' : /v[23]$/.test(id) ? 'vibe_math' : 'vibe_' + id.slice(-2)
        assert.ok(names.includes(prefix + '_status'), id + ' lacks status')
        if (!id.includes('vmu')) {
          for (const name of ['math_computation', prefix + '_start', prefix + '_resume', prefix + '_lean_run']) {
            assert.ok(names.includes(name), id + ' lacks ' + name)
          }
        }
        if (id.endsWith('v5')) assert.ok(names.includes('vibe_v5_feedback') && names.includes('vibe_v5_paper'))
        if (id.endsWith('-member')) {
          for (const name of ['pwsh', 'bash', 'web_search', 'subagent', 'ask_user_question', 'present']) {
            assert.ok(!names.includes(name), 'member should not inherit ' + name)
          }
        }
        const inspect = agent.ctx.tools.get(prefix + '_status', agent)
        assert.equal(typeof inspect?.execute, 'function', id + ' status is not callable')
        const raw = await inspect.execute({}, { agent, signal: AbortSignal.timeout(15000) })
        const status = typeof raw === 'string' ? JSON.parse(raw) : raw
        assert.equal(status.ok, true, id + ' status failed: ' + JSON.stringify(status)?.slice(0, 200))
        const math = names.filter(name => name.startsWith('vibe_') || name === 'math_computation').sort()
        // Match this installed DSH build, without a second hard-coded inventory.
        // VMU has only its status face in a bare DSH profile. Codex also opens
        // the framework catalog and optionally adds a named pack.
        const workspace = join(home, 'codex-surface', id)
        mkdirSync(workspace, { recursive: true })
        const codex = await createHost({ workspace, preset: id.slice('vibe-math-'.length) })
        try {
          const inventory = new Map(codex.catalog().map(spec => [spec.name, spec.parameters]))
          if (!id.includes('vmu')) assert.deepEqual([...inventory.keys()].sort(), math)
          for (const name of math) {
            assert.ok(inventory.has(name), id + ' missing from Codex: ' + name)
            assert.deepEqual(inventory.get(name), agent.ctx.tools.get(name, agent).parameters, id + ' schema differs: ' + name)
          }
          assert.equal((await codex.call(prefix + '_status')).ok, true)
          assert.equal(codex.events().workers.started, 0)
          console.log(id, 'DSH and Codex status + schema parity OK:', math.length)
        } finally { await codex.close() }
        console.log(id, 'first turn OK, tools:', names.length)
      } finally { await handle.dispose() }
    }
  } finally { await ctx.fiber.dispose() }
} finally {
  process.chdir(original)
  rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
