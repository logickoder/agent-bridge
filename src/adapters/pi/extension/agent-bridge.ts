// Standalone agent-bridge extension for Pi coding agent (docs/agents/pi.md).
// Copied to ~/.pi/agent/extensions/agent-bridge.ts by `agent-bridge install`. Node built-ins only, no local imports.

import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'

const CLI = process.env['AGENT_BRIDGE_BIN'] ?? 'agent-bridge'
const SESSION_ENV = 'PI_SESSION_ID'
const CLI_TIMEOUT_MS = 15_000
/** Pi waits for the turn-start fetch, so a hung daemon must not hold up the user's prompt. */
const DRAIN_TIMEOUT_MS = 1_500
const RESTART_MS = 1_000
const MAX_RESTART_MS = 30_000

interface PiContext {
  cwd?: string
  sessionManager?: { getSessionId?: () => string }
  isIdle?: () => boolean
  ui?: { notify?: (msg: string, level?: string) => void }
}

interface PiToolResult {
  content: { type: 'text'; text: string }[]
  details: Record<string, unknown>
}

/** Pi adds the message to the conversation as a user-role entry, after the user's prompt. */
interface PiTurnStart {
  message: { customType: string; content: string; display: boolean }
}

interface PiExtensionApi {
  on: (event: string, handler: (ev: Record<string, unknown>, ctx: PiContext) => void | Promise<PiTurnStart | void>) => void
  registerCommand: (name: string, opts: { description: string; handler: (args: string, ctx: PiContext) => Promise<void> | void }) => void
  registerTool: (def: {
    name: string
    label: string
    description: string
    parameters: Record<string, unknown>
    execute: (
      toolCallId: string,
      params: Record<string, unknown>,
      signal: AbortSignal | undefined,
      onUpdate: unknown,
      ctx: PiContext,
    ) => Promise<PiToolResult>
  }) => void
  sendUserMessage: (content: string, options?: { deliverAs?: 'steer' | 'followUp' }) => void
}

const textResult = (text: string): PiToolResult => ({
  content: [{ type: 'text', text }],
  details: {},
})

const envFor = (sid: string): NodeJS.ProcessEnv => ({ ...process.env, [SESSION_ENV]: sid })

const runCli = (args: string[], sid: string, cwd: string, input?: string, timeout = CLI_TIMEOUT_MS): Promise<string> =>
  new Promise((resolve, reject) => {
    const child = execFile(CLI, args, { env: envFor(sid), cwd, timeout }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr).trim() || err.message))
      else resolve(String(stdout).trim())
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(input ?? '')
  })

export default function agentBridgeExtension(pi: PiExtensionApi): void {
  /** The session that joined, kept because Pi may have moved on to another one by the time it shuts down. */
  let joined: { name: string; sid: string; cwd: string } | undefined
  /** Tells a message arriving between turns whether the session is idle. */
  let lastCtx: PiContext | undefined
  let stream: ChildProcess | undefined
  let restart: NodeJS.Timeout | undefined
  let restartDelay = RESTART_MS
  /** Set at shutdown. Pi loads the extension afresh for the next session, so this one never runs again. */
  let closed = false

  const stopStream = (): void => {
    clearTimeout(restart)
    const child = stream
    stream = undefined
    child?.kill()
  }

  const startStream = (sid: string, cwd: string): void => {
    if (stream) return
    clearTimeout(restart)
    const child = spawn(CLI, ['pi-stream'], { env: envFor(sid), cwd, stdio: ['pipe', 'pipe', 'ignore'] })
    stream = child
    // The stream says so before it ends for good, and stopStream clears `stream`. Ending any other way (a crash, a
    // kill, a CLI missing during an upgrade) would silence the session, so start it again. `close` comes after the last line.
    const died = (): void => {
      if (stream !== child) return
      stream = undefined
      restart = setTimeout(() => startStream(sid, cwd), restartDelay)
      restartDelay = Math.min(restartDelay * 2, MAX_RESTART_MS)
    }
    child.on('error', died)
    child.on('close', died)
    createInterface({ input: child.stdout }).on('line', line => {
      // A stream replaced or stopped can still have a line buffered. Its notice must not end the new one.
      if (stream !== child) return
      let parsed: unknown
      try {
        parsed = JSON.parse(line)
      } catch {
        return
      }
      if (typeof parsed !== 'object' || parsed === null) return
      const type: unknown = Reflect.get(parsed, 'type')
      const text: unknown = Reflect.get(parsed, 'text')
      if (typeof type !== 'string' || typeof text !== 'string') return
      restartDelay = RESTART_MS
      if (type !== 'message') {
        stopStream()
        joined = undefined
      }
      const idle = lastCtx?.isIdle?.() ?? true
      pi.sendUserMessage(text, idle ? undefined : { deliverAs: 'followUp' })
    })
  }

  const sessionIdOf = (ctx: PiContext): string => {
    const sid = ctx.sessionManager?.getSessionId?.()
    if (!sid) throw new Error('Pi session id is unavailable.')
    return sid
  }

  const cwdOf = (ctx: PiContext): string => ctx.cwd || process.cwd()

  const doJoin = async (ctx: PiContext, name?: string, take?: boolean): Promise<string> => {
    lastCtx = ctx
    const sid = sessionIdOf(ctx)
    const cwd = cwdOf(ctx)
    const cliArgs = ['join', '--kind', 'pi']
    if (take) cliArgs.push('--take')
    if (name) cliArgs.push(name)
    const out = await runCli(cliArgs, sid, cwd)
    if (closed) {
      // The session ended while the join ran, so shutdown found nothing to leave.
      await runCli(['leave', '--session', sid], sid, cwd).catch(() => {})
      return out
    }
    const match = /Joined agent-bridge as "([^"]+)"/.exec(out)
    if (match?.[1]) joined = { name: match[1], sid, cwd }
    startStream(sid, cwd)
    return out
  }

  const doLeave = async (ctx: PiContext): Promise<string> => {
    lastCtx = ctx
    const sid = sessionIdOf(ctx)
    const cwd = cwdOf(ctx)
    stopStream()
    joined = undefined
    return runCli(['leave', '--session', sid], sid, cwd)
  }

  pi.on('session_start', (_ev, ctx) => {
    lastCtx = ctx
  })

  pi.on('before_agent_start', async (_ev, ctx) => {
    lastCtx = ctx
    if (!joined) return
    const { sid, cwd } = joined
    try {
      const out = await runCli(['pi-drain'], sid, cwd, undefined, DRAIN_TIMEOUT_MS)
      if (!out) return
      const parsed: unknown = JSON.parse(out)
      if (typeof parsed !== 'object' || parsed === null) return
      const text: unknown = Reflect.get(parsed, 'text')
      const ids: unknown = Reflect.get(parsed, 'ids')
      if (typeof text !== 'string' || !Array.isArray(ids)) return
      // Not awaited: a failed ack only shows the messages again.
      void runCli(['pi-drain', '--ack', ...ids.map(String)], sid, cwd).catch(() => {})
      // A message, never the system prompt: a peer's words must not carry the operator's weight.
      return { message: { customType: 'agent-bridge', content: text, display: true } }
    } catch {
      // fail open
    }
  })

  pi.on('session_shutdown', async () => {
    closed = true
    stopStream()
    if (!joined) return
    const { sid, cwd } = joined
    joined = undefined
    await runCli(['leave', '--session', sid], sid, cwd).catch(() => {})
  })

  pi.registerCommand('bridge', {
    description: 'Join or leave agent-bridge (`/bridge [name]` or `/bridge off`)',
    handler: async (args, ctx) => {
      const trimmed = args.trim()
      if (trimmed === 'off' || trimmed === 'leave') {
        const out = await doLeave(ctx)
        ctx.ui?.notify?.(out || 'Left agent-bridge.', 'info')
        return
      }
      const out = await doJoin(ctx, trimmed || undefined)
      ctx.ui?.notify?.(out, 'info')
    },
  })

  pi.registerTool({
    name: 'bridge_join',
    label: 'Join agent-bridge',
    description:
      'Join agent-bridge, linking this Pi session to other agent sessions as named peers. Call when the user asks to join the bridge, optionally with a name. Calling it again renames this session.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Peer name. Omit for the automatic <folder>-pi.' },
        take: { type: 'boolean', description: 'Take a name already online in another session. Only when the user asks.' },
      },
      additionalProperties: false,
    },
    execute: async (_id, params, _signal, _onUpdate, ctx) => {
      const name = typeof params['name'] === 'string' && params['name'] ? params['name'] : undefined
      const take = params['take'] === true
      return textResult(await doJoin(ctx, name, take))
    },
  })

  pi.registerTool({
    name: 'bridge_send',
    label: 'Send bridge message',
    description: 'Send a message to another peer on agent-bridge. Call bridge_join first.',
    parameters: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Peer name or <agent>@<member> remote address.' },
        to_kind: { type: 'string', description: 'Instead of to: agent kind in this folder, as `bridge_peers` shows it.' },
        text: { type: 'string', description: 'Message text.' },
        no_wake: { type: 'boolean', description: 'Queue without waking the receiver, which may not see it for hours. Only for news that needs no action and can wait (acks, FYI). Leave it out for a request, a question, or anything they should know now.' },
      },
      additionalProperties: false,
    },
    execute: async (_id, params, _signal, _onUpdate, ctx) => {
      lastCtx = ctx
      if (!joined) throw new Error('not on agent-bridge yet. Call bridge_join first.')
      const sid = sessionIdOf(ctx)
      const cwd = cwdOf(ctx)
      const cliArgs = ['send', '--as', joined.name]
      if (params['no_wake'] === true) cliArgs.push('--no-wake')
      if (typeof params['to_kind'] === 'string' && params['to_kind']) cliArgs.push('--to-kind', params['to_kind'])
      else if (typeof params['to'] === 'string' && params['to']) cliArgs.push(params['to'])
      else throw new Error('pass one of "to" or "to_kind".')
      cliArgs.push('-')
      const text = typeof params['text'] === 'string' ? params['text'] : ''
      return textResult(await runCli(cliArgs, sid, cwd, text))
    },
  })

  pi.registerTool({
    name: 'bridge_peers',
    label: 'List bridge peers',
    description: 'List peers currently online on agent-bridge (pass all: true to include offline peers).',
    parameters: {
      type: 'object',
      properties: {
        all: { type: 'boolean', description: 'Include offline peers and queue sizes.' },
      },
      additionalProperties: false,
    },
    execute: async (_id, params, _signal, _onUpdate, ctx) => {
      lastCtx = ctx
      const sid = sessionIdOf(ctx)
      const cwd = cwdOf(ctx)
      const cliArgs = params['all'] === true ? ['peers', '--all'] : ['peers']
      return textResult(await runCli(cliArgs, sid, cwd))
    },
  })

  pi.registerTool({
    name: 'bridge_leave',
    label: 'Leave agent-bridge',
    description: 'Leave agent-bridge and stop receiving messages in this Pi session.',
    parameters: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    execute: async (_id, _params, _signal, _onUpdate, ctx) => textResult(await doLeave(ctx)),
  })
}
