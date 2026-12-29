import { z } from 'zod'
import { request } from '../client/index.js'
import { composeMessage } from '../compose.js'
import { formatPeers, formatSent, remoteView } from '../format.js'
import { defineTool, type Tool } from './server.js'
import { Address, PeerKind, PeerName } from '../schema.js'

/** A server either speaks for one fixed peer (`self`) or takes the sender's name on every call (`as`). */
export type ToolContext = ({ self: string } | { asHelp: string }) & {
  /** The calling agent's sessions, when the server knows them. Sends then carry them and count as verified. */
  sessions?: (meta: unknown) => string[]
}

export function bridgeTools(ctx: ToolContext): Tool[] {
  const self = 'self' in ctx ? ctx.self : undefined
  const asHelp = 'asHelp' in ctx ? ctx.asHelp : ''
  const send = defineTool({
    name: 'send',
    description: self
      ? `Send a message to another peer on agent-bridge. You are "${self}". It arrives live if the peer is listening, otherwise it waits in a queue. Use the peers tool to see names.`
      : `Send a message to another peer on agent-bridge. Pass \`as\`: ${asHelp}. It arrives live if the peer is listening, otherwise it waits in a queue.`,
    args: z.object({
      to: Address.optional().describe("Peer to send to, or <agent>@<member> for another user's agent on your network. The peers tool lists names. Pass this or to_kind."),
      to_kind: PeerKind.optional().describe(
        'Instead of to: the agent kind to send to. Picks the one online peer of that kind that joined from this folder (or the one joined peer, for a kind that cannot be woken), and fails if there are none or several.',
      ),
      text: z.string().optional().describe('The message. Plain text or markdown. Optional when report or attach is provided.'),
      no_wake: z.boolean().optional().describe('Queue without waking the receiver, which may not see it for hours. Only for news that needs no action and can wait (acks, FYI). Leave it out for a request, a question, or anything they should know now.'),
      report: z.record(z.string(), z.string()).optional().describe('Compact key/value status report (e.g. { status: "done", gate: "green" }).'),
      attach: z.array(z.string()).optional().describe('Absolute file paths to list as attachments (paths and sizes only, never inlined).'),
      as: PeerName.optional().describe(
        self ? `Ignored. This session is always "${self}".` : `Your own peer name: ${asHelp}. Required.`,
      ),
    }),
    run: async (args, meta) => {
      const from = self ?? args.as
      if (!from) throw new Error(`"as" is missing. This server does not know who you are. Pass ${asHelp}.`)
      if ((args.to === undefined) === (args.to_kind === undefined)) throw new Error('pass one of "to" or "to_kind". Name a peer, or a kind to reach the one in this folder.')
      const reportPairs = args.report ? Object.entries(args.report).map(([k, v]) => `${k}=${v}`) : []
      const { text, warnings } = composeMessage({ text: args.text, report: reportPairs, attach: args.attach, to: args.to }, 'Message is empty. Pass text, report, or attach.')
      // The server runs in the agent's working folder, the same folder join records.
      const target = args.to !== undefined ? { to: args.to } : { toKind: args.to_kind, folder: process.cwd() }
      const sessions = ctx.sessions?.(meta) ?? []
      const r = await request({ op: 'send', from, ...target, text, ...(args.no_wake ? { noWake: true } : {}), ...(sessions.length ? { sessions } : {}) }, 'sent')
      return [formatSent(r.to ?? args.to ?? '', r), ...(await warnings)].join('\n')
    },
  })

  const peers = defineTool({
    name: 'peers',
    description: 'List peers on agent-bridge who can be reached now. Offline peers are only counted; pass all for everyone with queue sizes.',
    args: z.object({ all: z.boolean().optional().describe('List offline peers too.') }),
    run: async args => {
      const r = await request({ op: 'status' }, 'status')
      return formatPeers(r.peers, { ...(args.all ? { all: true } : {}), ...(self ? { self } : {}), ...remoteView(r) })
    },
  })

  return [send, peers]
}
