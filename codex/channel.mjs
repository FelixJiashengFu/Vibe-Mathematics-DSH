// Bidirectional IPC. While a scheduler awaits a model turn, that very turn
// may need a tool from the scheduler. Do not serialize the two directions.
export function channel(peer, receive) {
  let seq = 0
  const pending = new Map()
  function rejectAll(err) {
    for (const waiter of pending.values()) waiter.reject(err)
    pending.clear()
  }
  peer.once('error', rejectAll)
  peer.once('disconnect', () => rejectAll(new Error('Research host disconnected')))
  peer.on('message', async ({ id, method, params, value, error }) => {
    if (!method) {
      const op = pending.get(id)
      pending.delete(id)
      if (error) op?.reject(Object.assign(new Error(error.message), { code: error.code }))
      else op?.resolve(value)
      return
    }
    let response
    try { response = { id, value: await receive(method, params) } }
    catch (e) {
      if (process.env.VIBE_MATH_DEBUG === '1') console.error(e)
      response = { id, error: { message: e.message || String(e), code: e.code } }
    }
    if (peer.connected) peer.send(response, err => { if (err) rejectAll(err) })
  })
  return function request(method, params = {}) {
    if (!peer.connected) return Promise.reject(new Error('Research host closed'))
    const id = ++seq
    const job = Promise.withResolvers()
    pending.set(id, job)
    try { peer.send({ id, method, params }, err => { if (err) job.reject(err) }) }
    catch (e) { job.reject(e) }
    return job.promise.finally(() => pending.delete(id))
  }
}
