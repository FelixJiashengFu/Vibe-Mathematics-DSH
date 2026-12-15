import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { withProvider } from './provider.mjs'
import { CodexClient } from '../app-server.mjs'

test('Codex threads execute scoped tools, keep context, deny inherited MCP and interrupt', { timeout: 30000 }, async t => {
  const requests = []
  const gotHang = Promise.withResolvers()
  const { dir, marker, env } = await withProvider(t, request => {
    requests.push(request)
    if (requests.length === 1) return {
      type: 'function_call', name: 'vibe_read', arguments: '{"key":"proof"}', id: 'fc_vibe', call_id: 'read_1', status: 'completed',
    }
    if (requests.length === 2) return '{"claim":"verified by worker"}'
    if (requests.length === 3) return 'continued'
    gotHang.resolve()
    return null
  }, { inherited: true })
  const c = new CodexClient({ env })
  t.after(() => c.close())
  const calls = []
  const agent = await c.start({
    cwd: dir, persona: 'Review independently',
    tools: [{ name: 'vibe_read', description: 'Read a proof', parameters: { type: 'object', properties: { key: { type: 'string' } } } }],
    execute: (name, args) => { calls.push([name, args]); return { lemma: 42 } },
  })
  assert.equal(await agent.turn('Read the proof'), '{"claim":"verified by worker"}')
  assert.deepEqual(calls, [['vibe_read', { key: 'proof' }]])
  assert.match(JSON.stringify(requests[1].input), /lemma/)
  assert.equal(await agent.turn('Continue this proof'), 'continued')
  assert.match(JSON.stringify(requests[2].input), /verified by worker/)
  assert.match(JSON.stringify(requests[0]), /Review independently/)
  const inventory = requests[0].tools.map(tool => tool.name || tool.type)
  assert.ok(inventory.includes('vibe_read'))
  for (const key of ['shell', 'exec_command', 'view_image', 'web_search', 'spawn_agent', 'list_mcp_resources']) {
    assert.ok(!inventory.includes(key), key)
  }
  assert.equal(existsSync(marker), false)
  const pending = agent.turn('Wait until cancelled')
  await gotHang.promise
  await agent.interrupt()
  await assert.rejects(pending, /interrupt/i)
  await agent.dispose()
  await c.close()
})
