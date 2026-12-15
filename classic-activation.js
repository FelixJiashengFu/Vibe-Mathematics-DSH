// V2–V5 share DSH's subagent/start and subagent/end events. The activation
// receipt acknowledges startup. Waiting for receipt.result here would block
// the scheduler until AFTER its end event, before it could record the owner.
import { randomUUID } from 'node:crypto'

function restrict(tools, filter) {
  try {
    tools.restrict(filter)
  } catch (error) {
    // 0.3 accepts any deny name, including tools registered later. Only
    // narrow an allow list, and only against the host's own inventory.
    const match = /known inherited tools:\s*([^]*)$/.exec(error.message)
    if (!match || !filter.allow) throw error
    const known = new Set(match[1].split(',').map(name => name.trim()))
    const allow = filter.allow.filter(name => known.has(name))
    if (!allow.length || allow.length === filter.allow.length) throw error
    tools.restrict({ ...filter, allow })
  }
}

export function bindClassicHost(ctx, preset) {
  const subagents = ctx.subagents
  const policies = new Map()
  const prefix = preset + '-scoped-'

  // Fresh activations no longer accept toolFilter or persona. The host
  // awaits agent/created before driving the first turn, including cold
  // sendMessage resumes. Throw here to abort creation on a bad filter.
  // A member from a former host process must be rebuilt by the preset's
  // resume flow, never woken with fewer restrictions.
  ctx.on('agent/created', ({ agent }) => {
    if (!agent.id.startsWith(prefix)) return
    const policy = policies.get(agent.session.header.parentSession)?.get(agent.id)
    if (!policy) throw new Error(preset + ': missing member policy, resume through the preset')
    if (policy.toolFilter) restrict(agent.ctx.tools, policy.toolFilter)
    if (policy.persona) {
      const prompt = agent.ctx.systemPrompt
      prompt.section({
        name: 'deployment:persona-prefix',
        order: prompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
        interpolate: false,
        text: policy.persona,
      })
    }
    policy.applied = true
  })
  ctx.on('agent/disposed', ({ agent }) => { policies.delete(agent.id) })

  return async function activate({ provider, label, request, signal }) {
    const { toolFilter, persona, ...task } = request
    const policy = { toolFilter, persona, applied: false }
    const childId = toolFilter || persona ? prefix + randomUUID() : undefined
    const parentId = task.parent.id
    if (childId) {
      if (!policies.has(parentId)) policies.set(parentId, new Map())
      policies.get(parentId).set(childId, policy)
    }
    try {
      // 0.2.1 reads request, 0.3 reads the same fields at the top level.
      // Supply both in ONE call. Retrying an ambiguous start could create
      // a second child. Caller delivery avoids duplicate model replies.
      const receipt = await subagents.startActivation({
        provider, label, signal, delivery: 'caller', childId, request: task, ...task,
      })
      receipt.result.catch(error => console.error(preset + ': child ' + receipt.childId + ' failed:', error))
      if (childId && (childId !== receipt.childId || !policy.applied)) {
        await receipt.dispose()
        throw new Error(preset + ': host did not apply the member policy')
      }
      return receipt
    } catch (error) {
      if (childId) policies.get(parentId)?.delete(childId)
      throw error
    }
  }
}
