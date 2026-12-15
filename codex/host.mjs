// A host for the shipped entrypoints. Scheduling, settlement, verification,
// storage formats and pack logic all remain owned by the original presets.
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { createWorkspace, createSubprocess, hostProcesses } from './workspace.mjs'
import { createMembers, memberTool, textOf } from './members.mjs'
import { MEMBER_SAFE_TOOLS } from '../vibe-math-vmu/packs/v5r/member-scope.js'

export const PRESETS = ['v2', 'v3', 'v4', 'v5', 'vmu', 'vmu-member']
export const PACKS = ['institute-min', 'research-core', 'v3', 'v3-core', 'v5r', 'example-data']
const RESERVED = /^vmu\.(safety\.|paths\.|packs\.|prompts\.overridesDir|turn\.childPreset)/
const launch = /_(start|resume|hire|add_researcher|add_member|message_agent)$/

export function integer(n, lo, hi, field) {
  if (!Number.isSafeInteger(n) || n < lo || n > hi) throw new Error(field + ' must be an integer in ' + lo + '..' + hi)
  return n
}
export function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a JSON object')
  return value
}
function result(value) {
  if (typeof value === 'string') {
    try { return JSON.parse(value) } catch { /* plain text command */ }
  }
  return value
}
function storage(ws) {
  const file = () => ws.resolve('vmu/codex-ballots.jsonl')
  const readAll = () => !fs.existsSync(file()) ? [] : fs.readFileSync(file(), 'utf8')
    .split('\n').filter(Boolean).map(s => JSON.parse(s))
  // The workspace lease serializes owners. A completion record reuses the
  // ticket allocated at admission, including after a cold restart.
  let last = readAll().reduce((max, row) => Math.max(max, row.ticket), 0)
  return {
    readAll,
    append(row) {
      const ticket = row.ticket ?? ++last
      fs.appendFileSync(file(), JSON.stringify({ ...row, ticket }) + '\n', { mode: 0o600, flush: true })
      return { ticket }
    },
  }
}

function workspaceTools(ws) {
  const fileArgs = { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false }
  const target = async ({ path }) => {
    const t = await ws.fs.resolve(path)
    const relative = t.targetKey.slice(ws.root.length + 1).replaceAll('\\', '/')
    if (!/^(VibeMath|vmu)(\/|$)/.test(relative)) throw new Error('Only research data is available')
    return t
  }
  return [
    { name: 'working_directory', description: 'Research workspace', parameters: { type: 'object', properties: {} },
      execute: () => ({ workspace: ws.root }) },
    { name: 'read', description: 'Read a research text file under VibeMath/ or vmu/.', parameters: fileArgs,
      async execute(args) {
        const t = await target(args)
        const s = await ws.fs.stat(t)
        if (!s || s.type !== 'file' || s.size > 1048576) throw new Error('Expected a research file up to 1 MiB')
        return { text: await ws.fs.readText(t) }
      } },
    { name: 'list_directory', description: 'List a directory under VibeMath/ or vmu/.', parameters: fileArgs,
      execute: async args => ws.fs.listDir(await target(args)) },
  ]
}

function configFor(options, ws, member) {
  const { settings = {}, packs = [] } = options
  for (const key of Object.keys(object(settings))) {
    if (!key.startsWith('vmu.') || RESERVED.test(key)) throw new Error('Invalid or reserved setting: ' + key)
  }
  if (!Array.isArray(packs) || packs.some(p => !PACKS.includes(p))) throw new Error('Choose shipped VMU packs only')
  return {
    root: ws.root, workspace: ws.root, packs, ...(member && { packToolAllow: MEMBER_SAFE_TOOLS }),
    vmu: {
      'vmu.tools.faces': ['*'], 'vmu.tools.allowAll': true, 'vmu.math.computation': 'auto',
      'vmu.turn.childPreset': 'vibe-math-vmu-member', 'vmu.safety.pathPolicy': 'workspace-only',
      ...settings,
    },
  }
}

export async function createHost({ workspace, preset, maxTurns = 0, parallel = 4, timeoutMs = 300000,
  model, provider, effort, packs, settings, project, institute, session = 'default' }, { client, execMode = 'off', subprocess } = {}) {
  if (!PRESETS.includes(preset)) throw new Error('Unknown preset')
  const member = preset === 'vmu-member'
  const vmu = preset.startsWith('vmu')
  if (preset !== 'v5' && (project || institute)) throw new Error('Use project and institute selectors only for V5')
  if (!vmu && (packs || settings)) throw new Error('Packs and settings require VMU')
  if (member && maxTurns) throw new Error('Member seats cannot launch other members')
  if (!/^[\p{L}\p{N}_.-]{1,64}$/u.test(session)) throw new Error('Invalid session key')
  const options = { preset, packs, settings, model, provider, effort,
    maxTurns: integer(maxTurns, 0, 10000, 'maxTurns'), parallel: integer(parallel, 1, 32, 'parallel'),
    timeoutMs: integer(timeoutMs, 1000, 86400000, 'timeoutMs') }
  const ws = createWorkspace(workspace)
  const config = vmu ? configFor(options, ws, member) : {}
  const dir = vmu ? 'vmu' : preset
  const entry = await import('../vibe-math-' + dir + '/vibe-math-' + dir + '.js')
  const sub = subprocess === undefined ? createSubprocess(ws, execMode) : subprocess
  const release = ws.acquire(preset)
  const sessionId = 'session-codex-' + createHash('sha256').update(JSON.stringify([ws.root, preset, session])).digest('hex').slice(0, 24)
  const selectionFile = 'VibeMath/.codex-' + sessionId + '.json'
  const validateSelection = pointer => {
    for (const part of [pointer.project, pointer.institute]) {
      if (typeof part !== 'string' || !part.trim() || /[\\/\0]/.test(part) || part === '.' || part === '..') throw new Error('Invalid V5 project or institute')
    }
    return { project: pointer.project, institute: pointer.institute }
  }
  function selection() {
    if (project || institute) return validateSelection({ project: project || 'default', institute: institute || 'institute' })
    const file = ws.resolve(selectionFile)
    if (fs.existsSync(file)) return validateSelection(JSON.parse(fs.readFileSync(file, 'utf8')))
  }
  async function remember(value) {
    if (preset === 'v5' && value?.ok && value.project && value.institute) {
      await ws.fs.writeText(await ws.fs.resolve(selectionFile), JSON.stringify(validateSelection(value)))
    }
  }
  const registry = new Map(), commands = new Map(), listeners = new Map()
  const files = workspaceTools(ws)
  const disposers = [], sections = [], journal = []
  let seq = 0, closed = false, handle, members
  function record(event) {
    journal.push({ ...event, seq: ++seq, time: new Date().toISOString() })
    if (journal.length > 256) journal.shift()
  }
  function register(map, spec) {
    if (!spec.name || map.has(spec.name)) throw new Error('Duplicate registration: ' + spec.name)
    map.set(spec.name, spec)
    return () => map.delete(spec.name)
  }
  async function emit(name, ...args) {
    for (const fn of listeners.get(name) || []) {
      const response = await fn(...args)
      if (response?.kind) return response
    }
  }
  function effect(fn) {
    const dispose = fn()
    if (typeof dispose === 'function') disposers.push(dispose)
    return dispose
  }
  const root = {
    id: sessionId, options: { provider, model }, session: { id: sessionId, header: { id: sessionId, cwd: ws.root, agentPreset: 'vibe-math-' + preset } },
    followup: message => record({ kind: 'report', text: textOf(message.content) }),
  }
  const tools = () => [...registry.values(), ...files]
  const ctx = {
    fs: ws.fs, sessionId, effect,
    sandboxPolicy: { workspaceRoot: ws.root, resolve: () => ({ workspaceRoot: ws.root }) },
    // A missing service would enable the VMU local child_process fallback.
    subprocess: hostProcesses(ws, sub, !vmu),
    tools: { register: spec => register(registry, spec), schemas: tools },
    commands: { register: spec => register(commands, spec) },
    systemPrompt: { section(spec) { sections.push(spec); return () => sections.splice(sections.indexOf(spec), 1) }, getSectionOrder: () => 0 },
    logger: Object.fromEntries(['debug', 'info', 'warn', 'error'].map(kind => [kind, (...parts) =>
      record({ kind, message: parts.map(String).join(' ').slice(0, 4096) })])),
    get: key => ctx[key],
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set())
      const hooks = listeners.get(name)
      hooks.add(fn)
      return () => hooks.delete(fn)
    },
    timeout(fn, ms) {
      const timer = setTimeout(fn, ms)
      return effect(() => () => clearTimeout(timer))
    },
    interval(fn, ms) {
      const timer = setInterval(fn, ms)
      return effect(() => () => clearInterval(timer))
    },
  }
  root.ctx = ctx
  const visible = () => [...registry.values()].filter(t => !member || memberTool(t.name, true))
  async function execute(name, args = {}, agent = root) {
    if (closed) throw new Error('Session closed')
    object(args)
    const child = agent !== root
    const spec = (child ? tools().filter(t => memberTool(t.name, vmu)) : visible()).find(t => t.name === name)
    if (!spec) throw new Error('Tool not available for this seat: ' + name)
    if (!child && launch.test(name)) members.assertBudget()
    if (preset === 'v5' && name === 'vibe_v5_configure') {
      validateSelection({ project: args.project ?? 'default', institute: args.institute ?? 'institute' })
    }
    if (vmu && (['vibe_vmu_set', 'vibe_v5_set', 'vibe_vmu_control'].includes(name) && RESERVED.test(args.key)
      || name === 'vibe_v5_configure' && Object.keys(args.params || {}).some(k => RESERVED.test(k)))) {
      throw new Error('Reserved VMU setting')
    }
    // Keep the VMU root observer bound to the office while carrying the real
    // child id/session into the pack's own caller and seat checks.
    const caller = vmu && child ? { id: agent.id, session: agent.session, ctx: agent.ctx } : agent
    const exec = { name, args, agent: caller, agentId: caller.id, sessionId, signal: new AbortController().signal }
    const before = await emit('tools/pre-execute', exec)
    if (before && ['deny', 'cancel', 'ask'].includes(before.kind)) throw new Error(before.reason)
    let value
    try {
      value = result(await spec.execute(args, exec))
      if (name === 'vibe_v5_configure' && !child) await remember(value)
      const after = await emit('tools/post-execute', exec, value)
      if (after?.kind === 'block') throw new Error(String(after.feedback))
      if (after?.kind === 'accept') value = after.value
      return value
    } finally {
      await emit('tools/result', exec, { isError: !value || value?.ok === false || !!value?.isError })
      if (!child) await emit('agent/turn-stopping', { agent: root })
    }
  }
  async function close() {
    if (closed) return
    closed = true
    const failures = []
    const cleanup = async fn => {
      try {
        const receipt = await fn()
        if (receipt?.exitFlush && !receipt.exitFlush.ok) {
          failures.push('VMU could not save all pending writes: ' + (receipt.exitFlush.code || 'exit flush failed'))
        }
      } catch (err) { failures.push(err.message || String(err)) }
    }
    try {
      await cleanup(() => members?.close())
      await cleanup(() => emit('agent/disposed', { agent: root }))
      for (const dispose of disposers.reverse()) await cleanup(dispose)
      await cleanup(() => sub?.close?.())
    } finally { release() }
    if (failures.length) throw new Error('Research session closed with errors: ' + failures.join(' | '))
  }
  try {
    if (vmu) ctx.store = storage(ws)
    members = createMembers({ root, ctx, ws, options, tools, emit, execute, record, client })
    handle = entry.mountWorkspace
      ? await entry.mountWorkspace(ctx, root, preset === 'v5' ? selection() : undefined)
      : await entry.apply(ctx, config)
    await handle?.ready?.()
    if (vmu) {
      const report = handle.packReport()
      if (report.errors.length || handle.status().installError || handle.settingsUnparsed().length) {
        throw new Error('VMU setup failed: ' + JSON.stringify([report.errors, handle.status().installError, handle.settingsUnparsed()]))
      }
    }
    if (!visible().length) throw new Error('No tools registered for ' + preset)
  } catch (err) { await close(); throw err }
  function events(after = 0) {
    return { cursor: seq, truncated: (journal[0]?.seq ?? 1) > after + 1, events: journal.filter(e => e.seq > after), workers: members.stats() }
  }
  return {
    root, ctx, close, events,
    describe: () => ({ session: sessionId, preset, workspace: ws.root, tools: visible().length,
      commands: [...commands.values()].map(({ name, input }) => ({ name, input })),
      packs: packs || [], appliedPacks: handle?.packReport?.().appliedPacks || [], execMode, workers: members.stats() }),
    catalog: () => visible().map(({ name, description, parameters }) => ({ name, description, parameters })),
    instructions: () => sections.slice().sort((a, b) => a.order - b.order).map(s => s.text).join('\n\n'),
    call: (name, args) => execute(name, args),
    async command(line) {
      const [, name, rawInput = ''] = /^\/?(\S+)(?:\s+([\s\S]*))?$/.exec(line.trim()) || []
      const cmd = commands.get(name)
      if (!cmd || closed) throw new Error('Unknown command: ' + name)
      if (/^(start|resume|hire|add|message|agent|run)\b/i.test(rawInput)) members.assertBudget()
      const reply = await cmd.handler({ agent: root, rawInput })
      const value = result(reply.text)
      if (/^configure\b/.test(rawInput)) await remember(value)
      return { kind: reply.kind, result: value }
    },
    addTurns(count) {
      if (member) throw new Error('Member seats cannot launch other members')
      members.addTurns(integer(count, 1, 10000, 'additional turns'))
      return members.stats()
    },
  }
}
