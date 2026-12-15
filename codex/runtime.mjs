// The VMU adapter has a module-scoped execution observer. Isolate every
// deployment in a process, including concurrent sessions on the same server.
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { channel } from './channel.mjs'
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
    const { execMode } = params
    host = await createHost(params, { client, execMode, subprocess: execMode === 'off' ? null : subprocess })
    return host.describe()
  }
  if (!host || stopped) throw new Error('No active host')
  if (method === 'execute') return executors.get(params.key)(params.name, params.args)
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

const request = channel(process, run)
const executors = new Map()
const client = {
  async start({ execute, ...spec }) {
    const key = randomUUID()
    const thread = await request('start', { key, spec })
    executors.set(key, execute)
    let pressure = 0
    return {
      ...thread,
      async turn(data) {
        const reply = await request('turn', { key, data })
        pressure = reply.pressure
        return reply.text
      },
      pressure: () => pressure,
      compact: () => request('compact', { key }),
      interrupt: () => request('interrupt', { key }),
      dispose() { executors.delete(key); return request('dispose', { key }) },
    }
  },
  close() { executors.clear() },
}

const subprocess = {
  resolveExecutable: data => request('resolve', { data }),
  spawn(spec) {
    const key = randomUUID()
    const collected = {}
    let buffer = ''
    const done = request('spawn', { key, spec }).then(reply => {
      for (const name of ['stdout', 'stderr']) collected[name] = { readFrom: () => reply[name] }
      return reply.outcome
    })
    const send = (method, data) => request(method, { key, data }).catch(() => {})
    return {
      collected, done, terminate: () => send('terminate'),
      stdin: { write(text) { buffer += text }, end(text = '') { send('stdin', buffer + text) } },
    }
  },
}
