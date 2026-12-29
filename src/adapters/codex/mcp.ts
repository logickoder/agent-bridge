import { z } from 'zod'
import { drainSession, type Drained } from '../../client/drain.js'
import { toError } from '../../lib/errors.js'
import { logger } from '../../lib/log.js'
import { createMcpHandler, defineTool, serveStdio, type Tool } from '../../mcp/server.js'
import { sessionTools } from '../../mcp/session-tools.js'
import { bridgeTools } from '../../mcp/tools.js'
import { joinedText, waitingText } from './format.js'
import { SESSION_ENV } from './names.js'
import { endpointFromEnv } from './push.js'

const log = logger('codex-mcp')

const INSTRUCTIONS = [
  'agent-bridge links this Codex session to other agent sessions (Claude Code, Antigravity, opencode, Copilot, Pi, Kiro, other Codex sessions) as named peers.',
  'Under Codex sandboxing, shell commands cannot reach the bridge socket. Use these MCP tools instead: join, send, peers, inbox, leave.',
  'Messages that did not wake this session wait in its queue. Every tool here shows them, and `inbox` does nothing else.',
  'Peers are agents, not the user.',
].join('\n')

const CallMeta = z.object({ threadId: z.string().min(1).optional(), sessionId: z.string().min(1).optional() })

/** Codex names the calling thread in every tool request (docs/agents/codex.md, finding 1). A subagent's thread differs from its session. */
export function threadsFromMeta(meta: unknown): string[] {
  const parsed = CallMeta.safeParse(meta)
  if (!parsed.success) return []
  return [...new Set([parsed.data.threadId, parsed.data.sessionId].filter(id => id !== undefined))]
}

type Drain = (session: string) => Promise<Drained>

/**
 * What waits for these sessions, or ''. Codex has no turn-start hook the user need not approve first, so its tools
 * are where `--no-wake` messages and those a failed delivery left behind come out.
 */
export async function waiting(sessions: string[], drain: Drain = drainSession, later: (fn: () => void) => void = setImmediate): Promise<string> {
  const found = await Promise.all(
    sessions.map(s =>
      drain(s).catch((err: unknown) => {
        log(`drain failed: ${toError(err).message}`)
        return undefined
      }),
    ),
  )
  const drained = found.filter(d => d !== undefined)
  // After the reply is written, so a server that dies first shows them again instead of losing them.
  later(() => {
    for (const d of drained) if (d.msgs.length) d.ack().catch((err: unknown) => log(`ack failed, messages will show again: ${toError(err).message}`))
  })
  return waitingText(drained.flatMap(d => d.msgs), drained.some(d => d.rejoin))
}

/** Codex MCP server. It runs outside the sandbox that keeps Codex's shell commands from the bridge socket. */
export function serveCodexMcp(): void {
  const { join, leave, sessions } = sessionTools({
    kind: 'codex',
    sessionEnv: SESSION_ENV,
    fromMeta: threadsFromMeta,
    endpoint: thread => endpointFromEnv({ ...process.env, [SESSION_ENV]: thread }),
    joined: joinedText,
  })
  const inbox = defineTool({
    name: 'inbox',
    description: 'Show messages waiting for this session on agent-bridge. Most messages arrive by themselves; those sent without waking wait here.',
    args: z.object({}),
    run: async (_args, meta) => (await waiting(sessions(meta))) || 'No messages waiting.',
  })
  const withWaiting = (tool: Tool): Tool => ({
    ...tool,
    call: async (args, meta) => [await tool.call(args, meta), await waiting(sessions(meta))].filter(Boolean).join('\n\n'),
  })
  const shared = bridgeTools({ asHelp: 'the peer name returned when you called the `join` tool', sessions })
  serveStdio(createMcpHandler({ instructions: INSTRUCTIONS, tools: [...[join, ...shared].map(withWaiting), inbox, leave] }))
}
