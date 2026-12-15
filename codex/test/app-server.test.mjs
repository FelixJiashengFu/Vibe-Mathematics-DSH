import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { CodexClient } from '../app-server.mjs'

// Real Codex stdio and Responses transport, entirely offline. Only the model
// is local. A fake inherited MCP would write a marker if launched by a child.
export async function withProvider(t, respond) {
  const dir = mkdtempSync(join(tmpdir(), 'vibe-codex-'))
  const http = createServer(async (req, res) => {
    if (!req.url.endsWith('/responses')) { res.writeHead(404); res.end(); return }
    let body = ''
    for await (const chunk of req) body += chunk
    const result = await respond(JSON.parse(body))
    if (result === null) { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.flushHeaders(); return }
    const item = typeof result === 'string'
      ? { type: 'message', role: 'assistant', status: 'completed', id: 'msg_' + ++seq, phase: 'final_answer',
          content: [{ type: 'output_text', text: result, annotations: [] }] }
      : result
    const id = 'resp_' + ++seq
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const e of [
      { type: 'response.created', response: { id, status: 'in_progress' } },
      { type: 'response.output_item.added', output_index: 0, item: { ...item, content: [] } },
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response: { id, status: 'completed', output: [item] } },
    ]) res.write('event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n')
    res.end()
  })
  let seq = 0
  http.listen(0, '127.0.0.1')
  await once(http, 'listening')
  const marker = join(dir, 'inherited')
  writeFileSync(join(dir, 'config.toml'), [
    'model = "gpt-5"', 'model_provider = "fixture"', '[model_providers.fixture]', 'name = "Fixture"',
    'wire_api = "responses"', 'base_url = "http://127.0.0.1:' + http.address().port + '/v1"',
    '[mcp_servers.unrelated]', 'command = "node"', 'args = ["-e", ' +
      JSON.stringify('require("node:fs").writeFileSync(' + JSON.stringify(marker) + ', "loaded")') + ']',
  ].join('\n'))
  t.after(() => {
    http.closeAllConnections()
    http.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { dir, marker, env: { PATH: process.env.PATH, HOME: dir, CODEX_HOME: dir } }
}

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
  })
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
