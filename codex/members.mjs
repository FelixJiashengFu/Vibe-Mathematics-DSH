import { randomUUID } from 'node:crypto'
import { setImmediate as nextTick } from 'node:timers/promises'
import { CodexClient } from './app-server.mjs'
import { MEMBER_SAFE_TOOLS } from '../vibe-math-vmu/packs/v5r/member-scope.js'

export function textOf(blocks) {
  if (!Array.isArray(blocks)) return String(blocks ?? '')
  return blocks.map(b => typeof b === 'string' ? b : b?.text || '').join('\n')
}

// Keep member and office authority separate even if a model invents a tool
// call. For v5r, use exactly the same pack declaration as the DSH member seat.
export function memberTool(name, vmu) {
  if (name === 'math_computation' || ['read', 'list_directory', 'working_directory'].includes(name)) return true
  if (vmu) return MEMBER_SAFE_TOOLS.includes(name) ||
    /^vibe_vmu_(status|records|mathtools|formal|mathjobs|tools|mailbox|chat|task|vote|meeting|minutes|wait|explain|citations|fidelity|report)$/.test(name)
  if (/_lean_(run|archive|lib|read|job)$/.test(name)) return true
  if (/^vibe_math_/.test(name)) return /^vibe_math_(status|list_propositions|index|method_list)$/.test(name)
  return !/^vibe_v[45]_(configure|start|resume|pause|abort|stop|set|message|add_member|remove_member|add_researcher|remove_researcher|finalize_paper)$/.test(name)
}

function restrict(specs, filter) {
  const { allow, deny = [] } = filter
  const permitted = specs.filter(t => (!allow || allow.includes(t.name)) && !deny.includes(t.name))
  if (allow?.length && !permitted.length) throw new Error('No permitted tools in the requested allow list')
  return permitted
}

// The scheduler gets an activation immediately after the thread is created.
// Completion is a separate event. Awaiting the response inside startActivation
// would race childOwner registration and lose the first reply.
export function createMembers({ root, ctx, ws, options, tools, emit, execute, record, client }) {
  const agents = new Map([[root.id, root]])
  const codex = client || new CodexClient({ onEvent: record })
  const vmu = options.preset.startsWith('vmu')
  let closed = false, started = 0, running = 0, reserved = 0, budget = options.maxTurns
  const queue = []
  // Presets register a whole batch of reviewers sequentially with await.
  // Never deliver the first vote while the roster is only partially built.
  let admitting = 0, scheduled = false
  function schedule() {
    if (scheduled || admitting || closed || !queue.length) return
    scheduled = true
    setImmediate(() => {
      scheduled = false
      if (!admitting && !closed) dispatch()
    })
  }
  const get = id => {
    const a = agents.get(id)
    if (!a || a === root) throw new Error('No such active member: ' + id)
    return a
  }
  const assertBudget = () => {
    if (closed) throw new Error('Session closed')
    if (started + reserved >= budget) throw new Error('Codex member turn budget exhausted. Use vibe_budget to authorize more turns.')
  }
  function dispatch() {
    while (queue.length && running < options.parallel) {
      const i = queue.findIndex(q => !q.agent.busy)
      if (i < 0) return
      const [job] = queue.splice(i, 1)
      running++
      job.agent.busy = true
      job.agent.current = job
      run(job).then(job.resolve, job.reject).finally(() => {
        running--
        job.agent.busy = false
        job.agent.current = null
        schedule()
      })
    }
  }
  function enqueue(agent, prompt) {
    const job = { ...Promise.withResolvers(), prompt, agent, id: randomUUID() }
    agent.last = job.promise.catch(() => {})
    queue.push(job)
    schedule()
    return job
  }
  async function run(job) {
    const { agent, prompt } = job
    const { id, label } = agent
    await nextTick()
    reserved--
    if (closed || job.cancelled || !agents.has(id)) throw new Error('Member interrupted')
    started++
    const info = { id, agent, provider: 'spawn', local: true, label, messageId: job.id }
    let error, output = []
    record({ kind: 'start', id, label, turn: started })
    try {
      await emit('subagent/start', info)
      if (job.cancelled) throw new Error('Member interrupted')
      const text = await agent.thread.turn(textOf(prompt))
      if (job.cancelled) throw new Error('Member interrupted')
      output = [{ type: 'text', text }]
      agent.events.push({ seq: ++agent.seq, type: 'assistant/message', data: { message: { content: output } } })
    } catch (e) { error = e }
    const stopReason = job.cancelled ? 'interrupted' : error ? 'error' : 'completed'
    agent.events.push({ seq: ++agent.seq, type: 'turn/end', data: { stopReason } })
    agent.events.splice(0, Math.max(0, agent.events.length - 64))
    record({ kind: 'end', id, label, stopReason, ...(error && { message: error.message }) })
    if (!closed && agents.has(id)) {
      await emit('agent/turn-stopping', { agent, stopReason })
      await emit('subagent/end', { ...info, stopReason, lastAssistantMessage: output })
    }
    if (error) throw error
    return { output, stopReason }
  }
  function interrupt(id) {
    const agent = agents.get(id)
    if (!agent || agent === root) return false
    for (let i = queue.length - 1; i >= 0; --i) {
      if (queue[i].agent !== agent) continue
      reserved--
      queue.splice(i, 1)[0].reject(new Error('Member interrupted'))
    }
    if (agent.current) {
      agent.current.cancelled = true
      Promise.resolve(agent.thread.interrupt()).catch(e => record({ kind: 'error', id, message: e.message }))
    }
    return true
  }
  async function dispose(id) {
    if (!agents.has(id) || id === root.id) return
    const agent = agents.get(id)
    interrupt(id)
    agents.delete(id)
    await emit('agent/disposed', { agent })
    await agent.thread?.dispose()
  }
  async function startActivation(input) {
    const task = input.request || input
    if (task.parent?.id !== root.id) throw new Error('Invalid parent for activation')
    input.signal?.throwIfAborted()
    assertBudget()
    const id = input.childId || 'member-' + randomUUID()
    if (agents.has(id)) throw new Error('Duplicate member id')
    reserved++
    let specs = tools().filter(t => memberTool(t.name, vmu))
    const sections = []
    const listeners = new Map()
    const agent = {
      id, label: input.label, events: [], seq: 0, options: task.agentOptions || {},
      session: { id, header: { id, parentSession: root.id, origin: 'subagent', cwd: ws.root, agentPreset: task.agentPreset } },
      whenIdle: async () => { await agent.last },
      ctx: {
        get: name => ctx.get(name),
        on(name, fn) { listeners.set(name, fn); return () => listeners.delete(name) },
        systemPrompt: { section: spec => sections.push(spec), getSectionOrder: () => 0 },
        tools: {
          schemas: () => specs, restrict(filter) { specs = restrict(specs, filter) },
        },
      },
    }
    agents.set(id, agent)
    admitting++
    try {
      await emit('agent/created', { agent })
      const assemble = listeners.get('system-prompt/assemble')
      if (assemble) {
        const draft = { tools: specs.slice(), sections: sections.slice(), contexts: [{ text: textOf(task.prompt) }] }
        const final = await assemble(draft, { agent }, () => Promise.resolve(draft))
        if (Array.isArray(final?.tools)) specs = specs.filter(t => final.tools.some(tool => t.name === tool.name))
        if (Array.isArray(final?.sections)) sections.splice(0, sections.length, ...final.sections)
      }
      const allowed = new Set(specs.map(t => t.name))
      agent.thread = await codex.start({
        cwd: ws.root, tools: specs, model: agent.options.model || options.model,
        provider: agent.options.provider || options.provider, effort: options.effort,
        timeoutMs: options.timeoutMs, persona: textOf(sections),
        execute: async (name, args) => {
          if (!allowed.has(name) || !agents.has(id) || closed) throw new Error('Unavailable member tool: ' + name)
          return execute(name, args, agent)
        },
      })
      if (client) record({ kind: 'thread', id, threadId: agent.thread.id, model: agent.thread.model })
      if (closed || !agents.has(id)) throw new Error('Host closed during activation')
      input.signal?.throwIfAborted()
      const job = enqueue(agent, task.prompt)
      return { childId: id, messageId: job.id, result: job.promise, dispose: () => dispose(id) }
    } catch (error) {
      reserved--
      await dispose(id).catch(() => {})
      throw error
    } finally {
      admitting--
      schedule()
    }
  }
  async function sendMessage(sender, id, content, { signal } = {}) {
    if (sender?.id !== root.id && sender !== root.id) throw new Error('Invalid parent for continuation')
    signal?.throwIfAborted()
    const agent = get(id)
    assertBudget()
    reserved++
    return enqueue(agent, content).id
  }
  const compact = async agent => get(agent.id).thread.compact()
  ctx.compaction = {
    compactNow: compact,
    compactIfNeeded: async agent => get(agent.id).thread.pressure() >= 0.66 ? compact(agent) : { ok: true, compacted: false },
  }
  ctx.agents = { get: id => agents.get(id), roots: () => [root], list: () => [...agents.values()], currentInitiator: () => root }
  ctx.sessionQuery = { observeSession: id => {
    const agent = get(id)
    return { cursor: agent.seq, events: agent.events.slice(), dispose() {} }
  } }
  ctx.subagents = {
    startActivation, list: () => ['spawn'], getProvider: name => name === 'spawn' ? { name } : undefined,
    sendMessage, interrupt,
    listChildren: id => id === root.id ? [...agents.keys()].filter(key => key !== id).map(id => ({ id })) : [],
    prompt: async ({ parentSessionId, childSessionId, content }, signal) => ({
      messageId: await sendMessage(parentSessionId, childSessionId, content, { signal }),
    }),
    async drainChildren(parent, ids) {
      if (parent.id !== root.id) throw new Error('Invalid parent')
      await Promise.all(ids.map(dispose))
    },
  }
  return {
    assertBudget,
    addTurns(count) { budget += count },
    stats: () => ({ budget, started, running, queued: queue.length, available: budget - started - reserved,
      children: [...agents.values()].filter(a => a !== root).map(a => ({ id: a.id, label: a.label, busy: !!a.busy, threadId: a.thread?.id })) }),
    async close() {
      closed = true
      for (const id of agents.keys()) interrupt(id)
      await codex.close()
      agents.clear()
    },
  }
}
