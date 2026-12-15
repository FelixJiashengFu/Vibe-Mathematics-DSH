#!/usr/bin/env node
// Dependency-free stdio MCP. The small outer tool list avoids name collisions
// (V2 and V3 both own vibe_math_*) and huge prompt budgets on every Codex turn.
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { PRESETS, PACKS, integer, object } from './host.mjs'
import { runtime, execMode, codexPath } from './session.mjs'

const str = { type: 'string' }, uint = { type: 'integer', minimum: 0 }
const obj = { type: 'object', additionalProperties: true }
const sid = { session: { ...str, description: 'Session ID returned by vibe_open.' } }
const wait = { ...uint, maximum: 25000, description: 'Wait up to this many ms. Default 5000.' }
function tool(name, description, properties, required = []) {
  const readOnly = ['vibe_doctor', 'vibe_catalog', 'vibe_events', 'vibe_result'].includes(name)
  return { name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false },
    ...(readOnly && { annotations: { readOnlyHint: true, openWorldHint: false } }) }
}
const tools = [
  tool('vibe_doctor', 'Check host versions, installed CLI path, execution policy, available presets and open sessions. Does not run a model.', {}),
  tool('vibe_open', 'Mount one Vibe Mathematics preset in an existing absolute research directory. Reopen with the same preset, directory and session key for stable project pointers. No member turns unless budgeted.', {
    workspace: { ...str, description: 'Absolute path to a dedicated research directory in the user’s project. Use the same workspace for recovery.' },
    preset: { ...str, enum: PRESETS }, session: { ...str, description: 'Optional stable key, default default. This is not the returned ID.' },
    project: { ...str, description: 'Optional existing V5 project to inspect without reconfiguring it.' },
    institute: { ...str, description: 'Optional V5 institute in that project.' },
    packs: { type: 'array', items: { ...str, enum: PACKS }, description: 'VMU only. Use ["v5r"] for an institute, [] for the framework.' },
    settings: { ...obj, description: 'VMU only. Dotted vmu.* keys. Safety and child policy are fixed.' },
    maxTurns: { ...uint, maximum: 10000, description: 'Authorized member model turns across all threads, default zero. Separate from tokens or tool calls.' },
    parallel: { ...uint, minimum: 1, maximum: 32, description: 'Concurrent member turns. Default 4.' },
    timeoutMs: { ...uint, minimum: 1000, maximum: 86400000, description: 'Member turn deadline. Default 300000.' },
    model: { ...str, description: 'Optional Codex model. Omit to use the configured default.' },
    provider: { ...str, description: 'Optional model provider identifier already configured in Codex.' },
    effort: { ...str, description: 'Optional reasoning effort supported by the selected Codex model.' },
  }, ['workspace', 'preset']),
  tool('vibe_catalog', 'List or search real preset tools. Use tool for the exact input schema, or guidance=true for the original office instructions. Read before writing or starting a run.', {
    ...sid, query: str, tool: str, offset: uint, guidance: { type: 'boolean' },
  }, ['session']),
  tool('vibe_call', 'Invoke a registered tool on this preset. Use the exact name and args from vibe_catalog. For a pending operation use vibe_result, never resubmit it.', {
    ...sid, tool: str, args: obj,
  }, ['session', 'tool']),
  tool('vibe_command', 'Run an original classic command line such as /vibe status, /v4 status or /v5 status. VMU uses vibe_call.', { ...sid, line: str }, ['session', 'line']),
  tool('vibe_events', 'Read worker starts, completions, failures, reports and remaining budget since a cursor. Use after=cursor and waitMs to wait for changes.', {
    ...sid, after: uint, waitMs: wait,
  }, ['session']),
  tool('vibe_result', 'Read a pending operation or next page of a large JSON result. Concatenate text pages in order and parse once. Do not reissue the original call.', {
    ...sid, job: str, offset: uint, waitMs: wait,
  }, ['session', 'job']),
  tool('vibe_budget', 'Authorize additional Codex member turns within the user’s approved budget. This does not restart a paused scheduler.', {
    ...sid, turns: { ...uint, minimum: 1, maximum: 10000 },
  }, ['session', 'turns']),
  tool('vibe_close', 'End the live deployment and cancel any remaining members. Pause running research first. Persisted projects are kept.', sid, ['session']),
]

const sessions = new Map()
const opening = new Set()
const PAGE = 18000
let stopping = false
const encode = value => JSON.stringify(value ?? null)
const asContent = (v, isError = false) => ({ content: [{ type: 'text', text: encode(v) }], isError })
const failure = err => asContent({ ok: false, error: err.message || String(err) }, true)
function check(value, schema, key = 'arguments') {
  if (schema.type === 'object') {
    object(value)
    for (const name of schema.required || []) if (!Object.hasOwn(value, name)) throw new Error('Missing ' + name)
    if (!schema.properties) return
    for (const [k, v] of Object.entries(value)) {
      if (!Object.hasOwn(schema.properties, k)) throw new Error('Unknown argument: ' + k)
      check(v, schema.properties[k], k)
    }
  } else if (schema.type === 'integer') integer(value, schema.minimum ?? 0, schema.maximum ?? Number.MAX_SAFE_INTEGER, key)
  else if (schema.type === 'array' && Array.isArray(value)) value.forEach(v => check(v, schema.items, key))
  else if (typeof value !== schema.type || (schema.enum && !schema.enum.includes(value))) throw new Error('Invalid ' + key)
}
function safeParse(line) {
  return JSON.parse(line, (key, value) => {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Unsafe property')
    return value
  })
}

async function open(params) {
  if (sessions.size + opening.size >= 16) throw new Error('Close an unused deployment before opening another')
  let info
  const host = runtime(params.workspace, () => {
    opening.delete(host)
    if (info && sessions.get(info.session)?.host === host) sessions.delete(info.session)
  })
  opening.add(host)
  try {
    info = await host.request('open', params)
    if (stopping) throw new Error('Server shutting down')
    sessions.set(info.session, { info, host, jobs: new Map() })
    return asContent(info)
  } catch (e) { await host.close().catch(() => {}); throw e }
  finally { opening.delete(host) }
}
function operation(entry, method, args) {
  const jobs = entry.jobs
  if (jobs.size >= 24) {
    const done = [...jobs].find(([, op]) => op.settled)
    if (!done) throw new Error('Too many pending requests')
    jobs.delete(done[0])
  }
  const job = randomUUID()
  const op = { job }
  jobs.set(job, op)
  op.ready = entry.host.request(method, args).then(value => {
    op.data = encode(value)
    op.failed = value?.ok === false || value?.isError === true || value?.kind === 'error'
  }).catch(e => { op.error = e }).finally(() => { op.settled = true })
  return op
}
async function read(entry, op, offset = 0, waitMs = 5000) {
  if (!op) throw new Error('Unknown or expired operation')
  if (!op.settled) await Promise.race([op.ready, delay(waitMs, null, { ref: false })])
  if (!op.settled) return asContent({ pending: true, job: op.job })
  if (op.error) { entry.jobs.delete(op.job); throw op.error }
  if (op.data.length <= PAGE) {
    entry.jobs.delete(op.job)
    return { content: [{ type: 'text', text: op.data }], isError: op.failed }
  }
  if (offset >= op.data.length) throw new Error('Offset exceeds result size')
  const next = offset + PAGE < op.data.length ? offset + PAGE : null
  return asContent({ job: op.job, offset, next, total: op.data.length, isError: op.failed, text: op.data.slice(offset, offset + PAGE) })
}
async function call({ name, arguments: args = {} }) {
  const def = tools.find(t => t.name === name)
  if (!def) throw new Error('Unknown Vibe Mathematics tool')
  check(args, def.inputSchema)
  if (name === 'vibe_doctor') {
    return asContent({ node: process.versions.node, codex: codexPath || null, execMode, presets: PRESETS, packs: PACKS,
      sessions: [...sessions.values()].map(({ info: { session, workspace, preset } }) => ({ session, workspace, preset })) })
  }
  if (name === 'vibe_open') return open(args)
  const entry = sessions.get(args.session)
  if (!entry) throw new Error('Unknown session. Check vibe_doctor or reopen the same project with vibe_open.')
  if (name === 'vibe_close') {
    sessions.delete(args.session)
    await entry.host.close()
    return asContent({ closed: true })
  }
  if (name === 'vibe_result') return read(entry, entry.jobs.get(args.job), args.offset, args.waitMs)
  if (name === 'vibe_events') {
    const end = Date.now() + (args.waitMs ?? 0)
    for (;;) {
      const events = await entry.host.request('events', args)
      if (events.events.length || Date.now() >= end) {
        if (encode(events).length <= PAGE) return asContent(events)
        break
      }
      await delay(Math.min(300, end - Date.now()))
    }
  }
  return read(entry, operation(entry, name.slice(5), args))
}

const send = data => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n')
function reject(id, code, message) { send({ id, error: { code, message } }) }
async function processMessage(line) {
  let req
  try { req = safeParse(line) } catch { reject(null, -32700, 'Invalid JSON'); return }
  if (req?.jsonrpc !== '2.0' || typeof req.method !== 'string') return reject(req?.id ?? null, -32600, 'Invalid request')
  const { id, method, params = {} } = req
  if (id == null) return
  let result
  if (method === 'initialize') {
    const supported = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
    result = { protocolVersion: supported.includes(params?.protocolVersion) ? params.protocolVersion : supported[0],
      capabilities: { tools: {} }, serverInfo: { name: 'vibe-math', version: '1.0.0' } }
  } else if (method === 'ping') result = {}
  else if (method === 'tools/list') result = { tools }
  else if (method === 'tools/call') {
    try { result = await call(params) } catch (e) { result = failure(e) }
  } else return reject(id, -32601, 'Method not found')
  if (!stopping) send({ id, result })
}

async function shutdown() {
  if (stopping) return
  stopping = true
  const all = [...opening, ...[...sessions.values()].map(s => s.host)]
  await Promise.allSettled(all.map(host => host.close()))
  process.exit()
}
const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
input.on('line', line => { if (line.trim()) processMessage(line).catch(err => reject(null, -32603, err.message)) })
input.once('close', shutdown)
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
process.stdout.on('error', shutdown)
