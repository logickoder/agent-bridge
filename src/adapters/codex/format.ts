import { batchText, guardedReply } from '../../format.js'
import type { Message } from '../../schema.js'

const codexReply = (m: Message): string => guardedReply(m, `reply: call the \`send\` MCP tool (to: "${m.from}", as: "${m.to}").`, 'the `peers` MCP tool')

/** What `join` prints for Codex after the name. */
export const joinedText = (name: string, pushed: boolean): string =>
  pushed
    ? `Messages arrive in this conversation directly via codex queue. Send with the \`send\` MCP tool (as: "${name}").`
    : `Direct delivery is unavailable here (no codex binary or thread id). Send with the \`send\` MCP tool (as: "${name}").`

/** Messages shown with a tool's result, and how to get direct delivery back if the bridge lost it. Empty: neither. */
export const waitingText = (msgs: Message[], rejoin: boolean): string =>
  [msgs.length ? batchText(msgs, codexReply) : '', rejoin ? 'Direct delivery to this session stopped. Call `join` again to restore it.' : ''].filter(Boolean).join('\n')

/** What `codex queue` delivers into the live thread. */
export const formatPushed = (msgs: Message[]): string => batchText(msgs, codexReply)
