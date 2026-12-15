import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createWorkspace, createSubprocess } from '../workspace.mjs'

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-math-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const root = path.join(dir, '研究 space')
  fs.mkdirSync(root)
  return { dir, root, ws: createWorkspace(root) }
}

test('confine the host to a real, dedicated workspace even after a symlink swap', async t => {
  const { dir, root, ws } = fixture(t)
  for (const bad of ['.', os.homedir(), path.parse(root).root, path.join(root, 'missing')]) {
    assert.throws(() => createWorkspace(bad))
  }
  const api = ws.fs
  const target = await api.resolve('a/证明.md', { cwd: root })
  assert.equal(await api.stat(target), undefined)
  await api.writeText(target, 'αβ')
  assert.equal(await api.readText(target), 'αβ')
  assert.equal((await api.listDir(await api.resolve('a')))[0].name, '证明.md')
  await api.deleteFile(target)
  fs.rmdirSync(path.join(root, 'a'))
  fs.symlinkSync(dir, path.join(root, 'a'), 'dir')
  await assert.rejects(api.writeText(target, 'escape'), /symlink/i)
  assert.equal(fs.existsSync(path.join(dir, '证明.md')), false)
  await assert.rejects(api.resolve('../x'), /outside/)
  await assert.rejects(api.resolve('.git/config'), /protected/)
  await assert.rejects(api.resolve('.codex/config.toml'), /protected/)
})

test('exclusive owner, explicit close and safe reuse after a dead PID', t => {
  const { ws, root } = fixture(t)
  const release = ws.acquire('v2')
  assert.throws(() => createWorkspace(root).acquire('v3'), /busy/i)
  release()
  const release2 = ws.acquire('v2')
  release()
  assert.throws(() => ws.acquire('v2'), /busy/i)
  release2()
  fs.writeFileSync(path.join(root, 'VibeMath', '.codex-host.lock'), JSON.stringify({ pid: 2147483647 }))
  ws.acquire('v5')()
})

test('external execution is opt-in, bounded, cancellable, and never borrows secrets', async t => {
  const { ws } = fixture(t)
  assert.equal(createSubprocess(ws), undefined)
  const sub = createSubprocess(ws, 'trusted')
  t.after(() => sub.close())
  assert.ok(await sub.resolveExecutable('node'))
  assert.throws(() => sub.spawn({ argv: ['node'], cwd: '..' }), /outside/)
  process.env.VIBE_TEST_PRIVATE = 'do-not-copy'
  t.after(() => { delete process.env.VIBE_TEST_PRIVATE })
  const h = sub.spawn({ argv: [process.execPath, '-e', 'console.log(process.env.VIBE_TEST_PRIVATE || "clean"); process.stdin.pipe(process.stdout)'],
    stdio: { stdin: 'pipe', stdout: { maxBytes: 9 } } })
  h.stdin.end('ABCDEFG')
  assert.equal((await h.done).exitCode, 0)
  assert.equal(h.collected.stdout.readFrom(0).text, 'clean\nABC')
  assert.ok(h.collected.stdout.readFrom(0).truncated)
  const long = sub.spawn({ argv: [process.execPath, '-e', 'setInterval(()=>{}, 1000)'] })
  long.terminate()
  assert.ok((await long.done).signal)
})

test('classic directory setup handles quotes without evaluating shell text', async t => {
  const { ws } = fixture(t)
  const { hostProcesses } = await import('../workspace.mjs')
  const api = hostProcesses(ws, null, true)
  const p = ws.resolve("VibeMath/O'Connor 项目/证明")
  const sh = script => api.spawn({ argv: ['/bin/sh', '-c', script] })
  const command = "mkdir -p '" + p.replaceAll("'", "'\\''") + "'"
  assert.equal((await sh(command).done).exitCode, 0)
  assert.ok(fs.statSync(p).isDirectory())
  assert.throws(() => sh(command + '; echo x'), /disabled/)
  assert.throws(() => sh("rm -f '/etc/passwd'"), /outside/)
  assert.throws(() => sh("rm -f '" + ws.resolve('VibeMath/.codex-host.lock') + "'"), /disabled/)
  assert.throws(() => hostProcesses(ws, null, false).spawn({ argv: ['/bin/sh', '-c', command] }), /disabled/)
})
