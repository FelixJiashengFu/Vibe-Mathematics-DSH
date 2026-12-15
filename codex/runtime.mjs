// The VMU adapter has a module-scoped execution observer. Isolate every
// deployment in a process, including concurrent sessions on the same server.
import fs from 'node:fs'
import { createHost, integer } from './host.mjs'

let host, stopped = false
function guidance() {
  const { preset } = host.describe()
  const dir = preset === 'vmu-member' ? 'vmu' : preset
  const source = fs.readFileSync(new URL('../vibe-math-' + dir + '/agent.cordis.yml', import.meta.url), 'utf8')
  // Only the static persona block, never the executable DSH YAML expressions.
  const prefix = source.match(/^    prefix: \|-\r?\n([\s\S]*?)^    text: \|-/m)?.[1] || ''
  return [prefix.replace(/^      /gm, '').trim(), host.instructions()].filter(Boolean).join('\n\n')
}
async function run(method, params) {
  if (method === 'open' && !host) {
    host = await createHost(params, { execMode: process.env.VIBE_MATH_EXEC || 'off' })
    return host.describe()
  }
  if (!host || stopped) throw new Error('No active host')
  if (method === 'catalog') {
    if (params.guidance) return { instructions: guidance() }
    const tools = host.catalog()
    if (params.tool) {
      const spec = tools.find(t => t.name === params.tool)
      if (!spec) throw new Error('Tool not available in this preset')
      return spec
    }
    const query = String(params.query || '').toLowerCase()
    const matches = tools.filter(t => (t.name + ' ' + t.description).toLowerCase().includes(query))
    const offset = integer(params.offset ?? 0, 0, 1000000, 'offset')
    const page = matches.slice(offset, offset + 24)
    return { total: matches.length, offset, next: offset + page.length < matches.length ? offset + page.length : null,
      tools: page.map(t => ({ name: t.name, description: t.description.slice(0, 180) })) }
  }
  if (method === 'call') return host.call(params.tool, params.args)
  if (method === 'command') return host.command(params.line)
  if (method === 'events') return host.events(integer(params.after ?? 0, 0, Number.MAX_SAFE_INTEGER, 'after'))
  if (method === 'budget') return host.addTurns(params.turns)
  if (method === 'close') { await shutdown(); return { closed: true } }
  throw new Error('Unknown host operation')
}
async function shutdown() {
  if (stopped) return
  stopped = true
  await host?.close()
}
process.on('disconnect', () => shutdown().finally(() => process.exit()))
process.on('message', async ({ id, method, params }) => {
  let response
  try { response = { id, value: await run(method, params) } }
  catch (e) {
    if (process.env.VIBE_MATH_DEBUG === '1') console.error(e)
    response = { id, error: e.message || String(e) }
  }
  if (process.connected) process.send(response, err => {
    if (err || stopped) process.exit(err ? 1 : 0)
  })
})
