import { z } from 'zod'
import { request } from '../client/index.js'
import { joinBridge } from '../client/join.js'
import { PeerName, type PeerKind } from '../schema.js'
import { defineTool, type Tool } from './server.js'

/** For agents that do not give their MCP servers a session id in the environment. */
export interface SessionToolsSpec {
  kind: PeerKind
  /** Env var the agent's shell has the session id in. The agent reads it there and passes it to `join`. */
  sessionEnv: string
  /** The calling sessions, for an agent that names them in each request. The first is the one that joins. */
  fromMeta?: (meta: unknown) => string[]
  endpoint: (session: string) => Record<string, string> | undefined
  joined: (name: string, pushed: boolean) => string
}

export interface SessionTools {
  join: Tool
  leave: Tool
  /** The sessions behind a call: those the request names, and the one that joined through this server. */
  sessions: (meta: unknown) => string[]
}

/** `join` and `leave` over MCP. A join remembers its session, so later sends are verified. */
export function sessionTools(spec: SessionToolsSpec): SessionTools {
  // Only the latest: after a new thread joins, the one before it must not be what `leave` ends.
  let joined: string | undefined
  const fromMeta = (meta: unknown): string[] => spec.fromMeta?.(meta) ?? []
  const sessions = (meta: unknown): string[] => [...new Set([...fromMeta(meta), ...(joined ? [joined] : [])])]

  const join = defineTool({
    name: 'join',
    description: 'Join agent-bridge with this session, or rename it. Incoming messages then reach this session, and its sends are verified.',
    args: z.object({
      session_id: z.string().min(1).optional().describe(`Value of \`$${spec.sessionEnv}\` in this session's shell. Needed only when \`join\` asks for it.`),
      name: PeerName.optional().describe(`Peer name. Omit for \`<folder>-${spec.kind}\`, with a number when that is taken.`),
      take: z.boolean().optional().describe('Take over a name already online in another session. Only when the user asks for it.'),
    }),
    run: async (args, meta) => {
      // The request's own id wins: an id the model typed can be wrong.
      const session = fromMeta(meta)[0] ?? args.session_id
      if (!session) throw new Error(`The session id is missing. Run \`echo "$${spec.sessionEnv}"\` in the shell. Call \`join\` again with it as session_id.`)
      return joinBridge({
        kind: spec.kind,
        session,
        name: args.name,
        take: args.take === true,
        folder: process.cwd(),
        endpoint: async () => spec.endpoint(session),
        joined: (name, pushed) => {
          joined = session
          return spec.joined(name, pushed)
        },
      })
    },
  })

  const leave = defineTool({
    name: 'leave',
    description: 'Leave agent-bridge. This session stops receiving messages.',
    args: z.object({ name: PeerName.optional().describe('Peer name to leave. Omit to leave with this session.') }),
    run: async (args, meta) => {
      if (args.name) {
        await request({ op: 'leave', as: args.name }, 'ok')
        return `Left agent-bridge (${args.name}).`
      }
      const session = fromMeta(meta)[0] ?? joined
      if (!session) throw new Error('This session has not joined. There is nothing to leave. Pass `name` to leave another peer.')
      await request({ op: 'leave', session }, 'ok')
      if (session === joined) joined = undefined
      return 'Left agent-bridge.'
    },
  })

  return { join, leave, sessions }
}
