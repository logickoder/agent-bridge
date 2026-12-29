import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Liveness } from '../../lib/process.js'
import type { Message } from '../../schema.js'
import { aliveWith, deliverWith, endpointFromEnv, type Run } from './push.js'

const msg: Message = { id: 'm1', from: 'b-claude', to: 'b-codex', text: 'hello', ts: '2026-12-29T00:00:00.000Z', verified: true }

describe('endpointFromEnv', () => {
  it('captures thread id, codex path, and optional CODEX_HOME', () => {
    expect(endpointFromEnv({ CODEX_THREAD_ID: 't-1', CODEX_HOME: '/tmp/ch' }, () => '/opt/homebrew/bin/codex')).toEqual({
      thread: 't-1',
      codex: '/opt/homebrew/bin/codex',
      codexHome: '/tmp/ch',
    })
    expect(endpointFromEnv({ CODEX_THREAD_ID: 't-1' }, () => '/opt/homebrew/bin/codex')).toEqual({
      thread: 't-1',
      codex: '/opt/homebrew/bin/codex',
    })
    expect(endpointFromEnv({}, () => '/opt/homebrew/bin/codex')).toBeUndefined()
    expect(endpointFromEnv({ CODEX_THREAD_ID: 't-1' }, () => undefined)).toBeUndefined()
  })
})

describe('deliverWith', () => {
  const endpoint = { thread: 't-1', codex: '/opt/homebrew/bin/codex', codexHome: '/tmp/ch' }

  it('runs codex queue with --message=<text> and --resume without a shell', async () => {
    const seen: { exe: string; args: string[]; env: NodeJS.ProcessEnv }[] = []
    const run: Run = async (exe, args, env) => {
      seen.push({ exe, args, env })
      return { code: 0, stdout: 'Queued message m1 for thread t-1.\n', stderr: '' }
    }
    await deliverWith(run)(endpoint, [{ ...msg, text: '--leading-dash and $(echo nope)' }])
    expect(seen[0]?.exe).toBe('/opt/homebrew/bin/codex')
    expect(seen[0]?.args.slice(0, 3)).toEqual(['queue', '--thread', 't-1'])
    expect(seen[0]?.args[3]).toMatch(/^--message=/)
    expect(seen[0]?.args[3]).toContain('--leading-dash and $(echo nope)')
    expect(seen[0]?.args[4]).toBe('--resume')
    expect(seen[0]?.env['CODEX_HOME']).toBe('/tmp/ch')
  })

  it('fails on non-zero exit and includes stderr', async () => {
    const run: Run = async () => ({ code: 1, stdout: '', stderr: 'thread not found' })
    await expect(deliverWith(run)(endpoint, [msg])).rejects.toThrow(/exit 1: thread not found/)
  })

  it('counts a message Codex queued for a closed thread as delivered, so it is not sent twice', async () => {
    const logged: string[] = []
    const stderr = 'Warning: message was queued, but could not resume thread t-1: start a local daemon or specify a server with --remote\n'
    await deliverWith(async () => ({ code: 0, stdout: 'Queued message q for thread t-1.\n', stderr }), m => logged.push(m))(endpoint, [msg])
    expect(logged).toHaveLength(1)
  })

  it('refuses to run anything but an absolute path to codex', async () => {
    const run: Run = async () => ({ code: 0, stdout: '', stderr: '' })
    await expect(deliverWith(run)({ ...endpoint, codex: '/tmp/evil' }, [msg])).rejects.toThrow(/only runs codex/)
    await expect(deliverWith(run)({ ...endpoint, codex: 'codex' }, [msg])).rejects.toThrow(/absolute path/)
  })
})

describe('aliveWith', () => {
  const endpoint = { thread: 't-1', codex: '/bin/codex', codexHome: '/tmp/ch' }
  const locks = path.join('/tmp/ch', 'thread-writer-locks')
  const lock = path.join(locks, 't-1.lock')
  const check = (server: Liveness, files: string[], ep: Record<string, string> = endpoint) =>
    aliveWith({ connect: async () => server, exists: f => files.includes(f) })(ep)

  it('is alive while the app-server runs and holds the thread', async () => {
    const probed: string[] = []
    const alive = aliveWith({
      connect: async sock => {
        probed.push(sock)
        return 'alive'
      },
      exists: f => f === lock,
    })
    expect(await alive(endpoint)).toBe('alive')
    expect(probed).toEqual([path.join('/tmp/ch', 'app-server-control', 'app-server-control.sock')])
  })

  it('is gone when the thread was unloaded, though the shared app-server still runs', async () => {
    expect(await check('alive', [locks, path.join(locks, 't-2.lock')])).toBe('gone')
  })

  it('takes the answer from the app-server when that is not up, even over a stale lock', async () => {
    expect(await check('gone', [locks, lock])).toBe('gone')
    expect(await check('unknown', [locks, lock])).toBe('unknown')
  })

  it('is unknown when Codex keeps no lock folder, and gone for a malformed endpoint', async () => {
    expect(await check('alive', [])).toBe('unknown')
    expect(await check('alive', [], {})).toBe('gone')
  })
})
