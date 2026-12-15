// One lazy, multiplexed Codex App Server per host. Each researcher owns a
// separate ephemeral thread. The preset's durable state handles cold restarts.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { executable } from './workspace.mjs'

const disabled = ['plugins', 'apps', 'hooks', 'memories', 'shell_tool', 'unified_exec',
  'multi_agent', 'multi_agent_v2', 'in_app_browser', 'view_image', 'image_generation',
  'skill_mcp_dependency_install', 'goals']
const args = ['app-server', '--stdio', '-c', 'web_search="disabled"', '-c', 'project_doc_max_bytes=0',
  ...disabled.flatMap(name => ['--disable', name])]
const asText = v => typeof v === 'string' ? v : JSON.stringify(v)

export class CodexClient {
  #child
  #ready
  #id = 0
  #pending = new Map()
  #threads = new Map()
  #closed = false
  #env
  #command
  #onEvent
  constructor({ env = process.env, command = env.VIBE_MATH_CODEX || executable('codex'), onEvent = () => {} } = {}) {
    this.#env = env
    this.#command = command
    this.#onEvent = onEvent
  }
  #send(message) {
    if (!this.#child?.stdin.writable) throw new Error('Codex App Server is not running')
    this.#child.stdin.write(JSON.stringify(message) + '\n')
  }
  #request(method, params, ms = 30000) {
    const id = ++this.#id
    const { promise, resolve, reject } = Promise.withResolvers()
    const timer = setTimeout(() => reject(new Error('Codex request timed out: ' + method)), ms)
    this.#pending.set(id, { resolve, reject })
    try { this.#send({ id, method, params }) } catch (err) { reject(err) }
    return promise.finally(() => { clearTimeout(timer); this.#pending.delete(id) })
  }
  #failed(error) {
    for (const p of this.#pending.values()) p.reject(error)
    for (const thread of this.#threads.values()) thread.active?.reject(error)
    if (!this.#closed) this.#onEvent({ kind: 'codex-error', message: error.message })
  }
  async #init(cwd) {
    if (!this.#command) throw new Error('Install the Codex CLI or set VIBE_MATH_CODEX to its absolute path')
    const proc = this.#child = spawn(this.#command, args, { cwd, env: this.#env, stdio: 'pipe', windowsHide: true })
    proc.on('error', err => this.#failed(err))
    proc.stdin.on('error', err => this.#failed(err))
    // Do not forward CLI logs or model data onto the MCP protocol stream.
    proc.stderr.resume()
    proc.once('close', code => this.#failed(new Error('Codex App Server exited (' + code + ')')))
    createInterface({ input: proc.stdout, crlfDelay: Infinity }).on('line', line => {
      try { this.#receive(JSON.parse(line)) } catch (err) { this.#failed(err) }
    })
    await this.#request('initialize', {
      clientInfo: { name: 'vibe_math', title: 'Vibe Mathematics', version: '1.0.0' },
      capabilities: { experimentalApi: true },
    })
    this.#send({ method: 'initialized', params: {} })
    // Empty TOML tables merge with existing entries. Disable every configured
    // server explicitly, including project-scoped ones. Never log their values.
    const { config } = await this.#request('config/read', { cwd, includeLayers: false })
    return Object.fromEntries(Object.keys(config.mcp_servers || {}).map(k => [k, { enabled: false }]))
  }
  #receive({ id, method, result, error, params }) {
    if (!method) {
      const waiting = this.#pending.get(id)
      if (error) waiting?.reject(new Error(error.message || 'Codex request failed'))
      else waiting?.resolve(result)
      return
    }
    const thread = this.#threads.get(params?.threadId)
    if (id != null) {
      // All other server-initiated requests (approvals, permissions, user input,
      // etc.) are unsupported. A worker cannot grant itself more authority.
      if (method !== 'item/tool/call' || !thread?.active || params.namespace ||
          !thread.names.has(params.tool) || (thread.active.id && thread.active.id !== params.turnId)) {
        this.#send({ id, error: { code: -32601, message: 'Unavailable in this research seat' } })
        return
      }
      const respond = (success, text) => {
        if (!this.#closed) this.#send({ id, result: { success, contentItems: [{ type: 'inputText', text }] } })
      }
      Promise.resolve().then(() => thread.execute(params.tool, params.arguments))
        .then(value => respond(value?.ok !== false && !value?.isError, asText(value) ?? 'null'),
          err => respond(false, err.message)).catch(err => this.#failed(err))
      return
    }
    if (!thread) return
    if (method === 'thread/tokenUsage/updated') thread.usage = params.tokenUsage
    const turn = thread.active
    if (!turn) return
    if (method === 'turn/started') turn.id ??= params.turn.id
    if (turn.id && (params.turn?.id || params.turnId) && turn.id !== (params.turn?.id || params.turnId)) return
    if (method === 'item/completed' && params.item.type === 'agentMessage') {
      if (params.item.phase !== 'commentary') turn.text = params.item.text
    }
    if (method === 'turn/completed') {
      const final = params.turn
      if (final.status !== 'completed') turn.reject(new Error(final.error?.message || 'Codex turn ' + final.status))
      else if (turn.compact) turn.resolve({ ok: true })
      else if (!turn.text) turn.reject(new Error('Codex finished without an assistant answer'))
      else turn.resolve(turn.text)
    }
  }
  async start({ cwd, persona, model, provider, effort, tools, execute, timeoutMs = 300000 }) {
    if (this.#closed) throw new Error('Codex client closed')
    const mcp_servers = await (this.#ready ??= this.#init(cwd))
    const { thread: { id }, model: resolvedModel } = await this.#request('thread/start', {
      cwd, ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only', environments: [],
      config: { mcp_servers, features: Object.fromEntries(disabled.map(k => [k, false])), web_search: 'disabled' },
      ...(model && { model }), ...(provider && { modelProvider: provider }),
      developerInstructions: [
        'You are a research member of Vibe Mathematics. Use only the supplied research tools.',
        'Return your final receipt exactly as requested in the task. Preserve uncertainty and do not invent evidence.',
        persona,
      ].filter(Boolean).join('\n\n'),
      dynamicTools: tools.map(t => ({ type: 'function', name: t.name,
        description: t.description, inputSchema: t.parameters, deferLoading: false })),
    })
    const state = { names: new Set(tools.map(t => t.name)), execute }
    this.#threads.set(id, state)
    this.#onEvent({ kind: 'thread', threadId: id, model: resolvedModel })
    const interrupt = async () => {
      const active = state.active
      if (!active) return
      active.interrupted = true
      if (active.id) await this.#request('turn/interrupt', { threadId: id, turnId: active.id }, 5000)
    }
    const run = async (text, compact = false) => {
      if (state.active || !this.#threads.has(id)) throw new Error('Thread busy or disposed')
      const turn = state.active = { ...Promise.withResolvers(), compact }
      const timer = setTimeout(() => {
        interrupt().catch(() => {})
        turn.reject(new Error('Codex turn timed out'))
      }, timeoutMs)
      const req = compact ? this.#request('thread/compact/start', { threadId: id }) :
        this.#request('turn/start', { threadId: id, input: [{ type: 'text', text }], ...(effort && { effort }) })
      req.then(res => {
        if (state.active !== turn) return
        turn.id ??= res.turn?.id
        if (turn.interrupted && turn.id) interrupt().catch(turn.reject)
      }, turn.reject)
      try { return await turn.promise } finally { clearTimeout(timer); state.active = null }
    }
    return {
      id, model: resolvedModel, turn: text => run(text), interrupt,
      compact: () => run(null, true),
      pressure: () => state.usage?.modelContextWindow ? state.usage.last.totalTokens / state.usage.modelContextWindow : 0,
      dispose: async () => {
        if (!this.#threads.has(id)) return
        await interrupt().catch(() => {})
        state.active?.reject(new Error('Codex thread disposed'))
        this.#threads.delete(id)
        if (!this.#closed) await this.#request('thread/unsubscribe', { threadId: id }, 5000)
      },
    }
  }
  async close() {
    if (this.#closed) return
    this.#closed = true
    this.#failed(new Error('Codex client closed'))
    this.#threads.clear()
    const proc = this.#child
    if (!proc || proc.exitCode !== null || !proc.pid) return
    const ended = once(proc, 'close').catch(() => {})
    proc.stdin.end()
    await Promise.race([ended, delay(1500, null, { ref: false })])
    if (proc.exitCode === null && !proc.signalCode) proc.kill('SIGKILL')
  }
}
