// No provider, subprocess or disk writes. Exercise the real adapter against both
// shapes of the activation service, including successful and rejected creation.
import assert from 'node:assert/strict'
import { bindClassicHost } from '../classic-activation.js'

const parent = { id: 'root' }
const signal = AbortSignal.timeout(5000)
const request = {
  parent,
  prompt: [{ type: 'text', text: 'Find the next term' }],
  agentOptions: { provider: 'test', model: 'stub' },
}
const spec = { provider: 'spawn', label: 'solver', signal, request }

for (const version of ['0.2.1', '0.3.0']) {
  const hooks = {}
  const calls = []
  const filters = []
  const personas = []
  const makeChild = id => ({
    id,
    session: { header: { parentSession: parent.id } },
    ctx: {
      tools: {
        restrict(filter) {
          if (filter.allow?.includes('stale')) throw new Error('unknown tool; known inherited tools: read, write')
          filters.push(filter)
        },
      },
      systemPrompt: {
        getSectionOrder: () => 0,
        section: section => personas.push(section.text),
      },
    },
  })
  let disposed = 0
  let skipHook = false
  const ctx = {
    on(name, handler) { hooks[name] = handler },
    subagents: {
      async startActivation(input) {
        calls.push(input)
        const task = version === '0.2.1' ? input.request : input
        assert.equal(input.signal, signal)
        assert.equal(input.provider, 'spawn')
        assert.equal(input.label, 'solver')
        assert.equal(input.delivery, 'caller')
        assert.equal(task.parent, parent)
        assert.equal(task.prompt, request.prompt)
        assert.equal(task.agentOptions, request.agentOptions)
        const childId = input.childId ?? 'plain'
        if (!skipHook) await hooks['agent/created']({ agent: makeChild(childId) })
        // Intentionally pending. Startup must return before subagent/end.
        return { childId, result: new Promise(() => {}), dispose: async () => { disposed++ } }
      },
    },
  }
  const activate = bindClassicHost(ctx, 'vibe-math-v5')
  assert.equal((await activate(spec)).childId, 'plain')
  assert.equal(filters.length, 0)
  const policy = { allow: ['read', 'stale'], deny: ['write', 'future'] }
  const scoped = await activate({ ...spec, request: { ...request, toolFilter: policy, persona: 'Researcher' } })
  assert.equal(calls.length, 2)
  const resume = () => hooks['agent/created']({ agent: makeChild(scoped.childId) })
  resume()
  assert.deepEqual(personas, ['Researcher', 'Researcher'])
  assert.deepEqual(filters, Array(2).fill({ allow: ['read'], deny: ['write', 'future'] }))
  hooks['agent/disposed']({ agent: parent })
  assert.throws(resume, /missing member policy/)
  await assert.rejects(activate({ ...spec, request: { ...request, toolFilter: { allow: ['stale'] } } }), /unknown tool/)
  skipHook = true
  await assert.rejects(activate({ ...spec, request: { ...request, toolFilter: policy } }), /did not apply/)
  assert.equal(disposed, 1)
  assert.equal(calls.length, 4)
  console.log('PASS classic activation', version)
}
