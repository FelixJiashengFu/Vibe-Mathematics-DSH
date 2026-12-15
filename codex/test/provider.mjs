import { mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
// Real Codex stdio and Responses transport, entirely offline. Only the model
// is local. A fake inherited MCP would write a marker if launched by a child.
export async function withProvider(t, respond, { inherited = false } = {}) {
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
    ...(inherited ? ['[mcp_servers.unrelated]', 'command = "node"', 'args = ["-e", ' +
      JSON.stringify('require("node:fs").writeFileSync(' + JSON.stringify(marker) + ', "loaded")') + ']'] : []),
  ].join('\n'))
  t.after(async () => {
    http.closeAllConnections()
    http.close()
    // The CLI can finish a marketplace cache write just after stdio closes.
    await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 })
  })
  // The CLI can otherwise start a background clone of the public curated
  // catalog in its disposable home while testing an unrelated local plugin.
  // Isolate both git and HTTP fallback transports in this fixture only.
  const env = {
    PATH: process.env.PATH, HOME: dir, CODEX_HOME: dir,
    GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0',
    HTTP_PROXY: 'http://127.0.0.1:1', HTTPS_PROXY: 'http://127.0.0.1:1', NO_PROXY: 'localhost,127.0.0.1',
  }
  return { dir, marker, env }
}
