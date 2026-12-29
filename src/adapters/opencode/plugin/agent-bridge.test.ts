import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPlugin, type Exec, type Spawn, type Tool } from './agent-bridge.js'

/** A fake opencode ctx: records registered tools and prompts. */
function fakeCtx() {
  const tools: Tool[] = []
  const prompts: { sessionID: string; text: string }[] = []
  return {
    tools,
    prompts,
    ctx: {
      location: { directory: '/p/proj' },
      tool: { transform: async (fn: (e: { add: (t: Tool) => void }) => void) => fn({ add: t => tools.push(t) }) },
      session: { prompt: async (p: { sessionID: string; text: string }) => void prompts.push(p) },
    },
  }
}

const toolCtx = { sessionID: 'ses_1' }

describe('opencode plugin', () => {
  it('joins with the session id in the environment and starts a stream for that session', async () => {
    const execs: { args: string[]; env: NodeJS.ProcessEnv; cwd: string }[] = []
    const exec: Exec = async (args, env, cwd) => {
      execs.push({ args, env, cwd })
      return 'Joined agent-bridge as "proj-opencode".\nMessages arrive in this session directly.'
    }
    const stream = new PassThrough()
    const spawned: NodeJS.ProcessEnv[] = []
    const spawn: Spawn = env => {
      spawned.push(env)
      return { stdout: stream, kill: () => {} }
    }
    const f = fakeCtx()
    await createPlugin({ exec, spawn }).setup(f.ctx)
    const join = f.tools.find(t => t.name === 'bridge_join')
    const out = await join?.execute({}, toolCtx)
    expect(out?.content).toContain('proj-opencode')
    expect(execs[0]?.args).toEqual(['join', '--kind', 'opencode'])
    expect(execs[0]?.env['OPENCODE_SESSION_ID']).toBe('ses_1')
    expect(execs[0]?.cwd).toBe('/p/proj')
    expect(spawned[0]?.['OPENCODE_SESSION_ID']).toBe('ses_1')

    stream.write(`${JSON.stringify({ type: 'message', text: 'hello from agy' })}\n`)
    await new Promise(r => setTimeout(r, 10))
    expect(f.prompts).toEqual([{ sessionID: 'ses_1', text: 'hello from agy' }])
  })

  it('sends as the joined name, with the text on stdin, and refuses before join', async () => {
    const execs: string[][] = []
    const inputs: (string | undefined)[] = []
    const exec: Exec = async (args, _env, _cwd, input) => {
      execs.push(args)
      inputs.push(input)
      return args[0] === 'join' ? 'Joined agent-bridge as "proj-opencode".' : 'Delivered live to agy (id x).'
    }
    const spawn: Spawn = () => ({ stdout: new PassThrough(), kill: () => {} })
    const f = fakeCtx()
    await createPlugin({ exec, spawn }).setup(f.ctx)
    const send = f.tools.find(t => t.name === 'bridge_send')
    await expect(send?.execute({ to: 'agy', text: 'hi' }, toolCtx)).rejects.toThrow(/join first/)
    await f.tools.find(t => t.name === 'bridge_join')?.execute({}, toolCtx)
    const out = await send?.execute({ to: 'agy', text: 'hi' }, toolCtx)
    expect(out?.content).toMatch(/Delivered live/)
    expect(execs[1]).toEqual(['send', '--as', 'proj-opencode', 'agy', '-'])
    expect(inputs[1]).toBe('hi')
    await send?.execute({ to_kind: 'claude', text: '-' }, toolCtx)
    expect(execs[2]).toEqual(['send', '--as', 'proj-opencode', '--to-kind', 'claude', '-'])
    expect(inputs[2]).toBe('-')
  })

  it('shares and unshares the joined name with the session id, and refuses before join', async () => {
    const execs: { args: string[]; env: NodeJS.ProcessEnv }[] = []
    const exec: Exec = async (args, env) => {
      execs.push({ args, env })
      return args[0] === 'join' ? 'Joined agent-bridge as "proj-opencode".' : 'ok'
    }
    const spawn: Spawn = () => ({ stdout: new PassThrough(), kill: () => {} })
    const f = fakeCtx()
    await createPlugin({ exec, spawn }).setup(f.ctx)
    const share = f.tools.find(t => t.name === 'bridge_share')
    await expect(share?.execute({ on: true }, toolCtx)).rejects.toThrow(/join first/)
    await f.tools.find(t => t.name === 'bridge_join')?.execute({}, toolCtx)
    await share?.execute({ on: true }, toolCtx)
    await share?.execute({ on: false }, toolCtx)
    expect(execs.slice(1).map(e => e.args)).toEqual([
      ['net', 'share', 'proj-opencode'],
      ['net', 'unshare', 'proj-opencode'],
    ])
    expect(execs[1]?.env['OPENCODE_SESSION_ID']).toBe('ses_1')
  })

  it('auto-joins on session.created and auto-leaves on session.deleted when enabled', async () => {
    const execs: { args: string[]; env: NodeJS.ProcessEnv; cwd: string }[] = []
    const exec: Exec = async (args, env, cwd) => {
      execs.push({ args, env, cwd })
      return args[0] === 'join' ? 'Joined agent-bridge as "proj-opencode".' : 'ok'
    }
    let killed = 0
    const spawn: Spawn = () => ({ stdout: new PassThrough(), kill: () => void killed++ })
    const events = [
      { type: 'session.created', location: { directory: '/p/other' }, data: { sessionID: 'ses_other' } },
      { type: 'session.created', data: { sessionID: 'ses_nodir' } },
      { type: 'session.created', location: { directory: '/p/proj' }, data: { sessionID: 'ses_child', parentID: 'ses_auto' } },
      { type: 'session.created', location: { directory: '/p/proj' }, data: { sessionID: 'ses_auto' } },
      { type: 'session.deleted', location: { directory: '/p/proj' }, data: { sessionID: 'ses_auto' } },
    ]
    const f = fakeCtx()
    const ctx = {
      ...f.ctx,
      event: {
        subscribe: async function* () {
          for (const ev of events) yield ev
        },
      },
    }
    await createPlugin({ exec, spawn, shouldAutoJoin: () => true }).setup(ctx)
    await new Promise(r => setTimeout(r, 20))
    expect(execs.map(e => [e.args, e.env['OPENCODE_SESSION_ID']])).toEqual([
      [['join', '--kind', 'opencode'], 'ses_auto'],
      [['leave', '--session', 'ses_auto'], 'ses_auto'],
    ])
    expect(killed).toBe(1)
  })

  it('logs when a session.created has no directory and auto-join is on, and stays quiet when it is off', async () => {
    const written: string[] = []
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
      written.push(String(chunk))
      return true
    })
    try {
      for (const enabled of [true, false]) {
        written.length = 0
        const exec: Exec = async () => 'Joined agent-bridge as "proj-opencode".'
        const spawn: Spawn = () => ({ stdout: new PassThrough(), kill: () => {} })
        const f = fakeCtx()
        const ctx = {
          ...f.ctx,
          event: {
            subscribe: async function* () {
              yield { type: 'session.created', data: { sessionID: 'ses_nodir' } }
            },
          },
        }
        await createPlugin({ exec, spawn, shouldAutoJoin: () => enabled }).setup(ctx)
        await new Promise(r => setTimeout(r, 20))
        const logged = written.filter(line => line.includes('session.created event has no directory'))
        expect(logged).toHaveLength(enabled ? 1 : 0)
      }
    } finally {
      stderr.mockRestore()
    }
  })

  it('adds queued messages at turn start without starting a turn, and acks only after', async () => {
    const execs: string[][] = []
    let queued = true
    const exec: Exec = async args => {
      execs.push(args)
      if (args[0] === 'join') return 'Joined agent-bridge as "proj-opencode".'
      if (args[0] === 'opencode-drain' && args[1] === '--ack') {
        queued = false
        return ''
      }
      return queued ? JSON.stringify({ text: '[agent-bridge] agy->proj-opencode #m1 [queued, no reply needed]', ids: ['m1'] }) : ''
    }
    const spawn: Spawn = () => ({ stdout: new PassThrough(), kill: () => {} })
    const added: { sessionID: string; text: string; resume?: boolean }[] = []
    const f = fakeCtx()
    let release: () => void = () => {}
    const gate = new Promise<void>(r => (release = r))
    const events = [
      { type: 'session.execution.started', data: { sessionID: 'ses_1' } },
      { type: 'session.execution.started', data: { sessionID: 'ses_other' } },
      { type: 'session.execution.succeeded', data: { sessionID: 'ses_1' } },
    ]
    const ctx = {
      ...f.ctx,
      session: { ...f.ctx.session, synthetic: async (p: { sessionID: string; text: string; resume?: boolean }) => void added.push(p) },
      event: {
        subscribe: async function* () {
          await gate
          for (const ev of events) yield ev
        },
      },
    }
    await createPlugin({ exec, spawn }).setup(ctx)
    await f.tools.find(t => t.name === 'bridge_join')?.execute({}, toolCtx)
    release()
    await new Promise(r => setTimeout(r, 20))
    expect(added).toEqual([{ sessionID: 'ses_1', text: '[agent-bridge] agy->proj-opencode #m1 [queued, no reply needed]', resume: false }])
    expect(f.prompts).toEqual([])
    expect(execs.slice(1)).toEqual([['opencode-drain'], ['opencode-drain', '--ack', 'm1']])
  })

  it('refuses a nested report value instead of sending [object Object]', async () => {
    const exec: Exec = async args => (args[0] === 'join' ? 'Joined agent-bridge as "proj-opencode".' : 'ok')
    const spawn: Spawn = () => ({ stdout: new PassThrough(), kill: () => {} })
    const f = fakeCtx()
    await createPlugin({ exec, spawn }).setup(f.ctx)
    await f.tools.find(t => t.name === 'bridge_join')?.execute({}, toolCtx)
    const send = f.tools.find(t => t.name === 'bridge_send')
    await expect(send?.execute({ to: 'agy', report: { gate: { unit: 'green' } } }, toolCtx)).rejects.toThrow(/must be a string/)
  })

  describe('when the stream ends', () => {
    /** A joined session whose streams the test ends by hand. */
    async function joined() {
      const streams: { stdout: PassThrough; end: () => void; killed: boolean }[] = []
      const spawn: Spawn = (_env, _cwd, end) => {
        const s = { stdout: new PassThrough(), end, killed: false }
        streams.push(s)
        return { stdout: s.stdout, kill: () => void (s.killed = true) }
      }
      const f = fakeCtx()
      const cleanup = await createPlugin({ exec: async () => 'Joined agent-bridge as "proj-opencode".', spawn }).setup(f.ctx)
      const run = (name: string) => f.tools.find(t => t.name === name)?.execute({}, toolCtx)
      await run('bridge_join')
      const say = async (i: number, line: object) => {
        streams[i]?.stdout.write(`${JSON.stringify(line)}\n`)
        await vi.advanceTimersByTimeAsync(0)
      }
      return { streams, run, say, cleanup, prompts: f.prompts }
    }
    beforeEach(() => void vi.useFakeTimers())
    afterEach(() => void vi.useRealTimers())

    it('starts it again after a crash, once, and later each time until a message arrives', async () => {
      const { streams, say, prompts } = await joined()
      // A failed start can report both an error and a close.
      streams[0]?.end()
      streams[0]?.end()
      await vi.advanceTimersByTimeAsync(999)
      expect(streams).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(streams).toHaveLength(2)

      streams[1]?.end()
      await vi.advanceTimersByTimeAsync(1999)
      expect(streams).toHaveLength(2)
      await vi.advanceTimersByTimeAsync(1)
      expect(streams).toHaveLength(3)

      await say(2, { type: 'message', text: 'after the crash' })
      expect(prompts).toEqual([{ sessionID: 'ses_1', text: 'after the crash' }])
      streams[2]?.end()
      await vi.advanceTimersByTimeAsync(1000)
      expect(streams).toHaveLength(4)
    })

    it('stays down after a notice that it was stopped or taken over', async () => {
      const { streams, say } = await joined()
      await say(0, { type: 'notice', text: 'stopped' })
      streams[0]?.end()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(streams).toHaveLength(1)
    })

    it('stays down after a leave or an unload, even while waiting to start again', async () => {
      for (const crashFirst of [false, true]) {
        const left = await joined()
        if (crashFirst) left.streams[0]?.end()
        await left.run('bridge_leave')
        left.streams[0]?.end()
        const unloaded = await joined()
        if (crashFirst) unloaded.streams[0]?.end()
        unloaded.cleanup()
        unloaded.streams[0]?.end()
        await vi.advanceTimersByTimeAsync(60_000)
        expect([left.streams.length, unloaded.streams.length]).toEqual([1, 1])
        expect(left.streams[0]?.killed).toBe(true)
      }
    })

    it('starts at once on a rejoin while waiting, and not twice', async () => {
      const { streams, run } = await joined()
      streams[0]?.end()
      await run('bridge_join')
      expect(streams).toHaveLength(2)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(streams).toHaveLength(2)
    })
  })
})
