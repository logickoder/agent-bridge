import { batchText, guardedReply } from '../../format.js'
import type { Message } from '../../schema.js'

const copilotReply = (m: Message): string => guardedReply(m, `reply: call bridge_send (to: "${m.from}").`, 'bridge_peers')

/** What `join` prints for Copilot CLI after the name. */
export const joinedText = (): string => 'Messages arrive in this session through the agent-bridge extension. Send with bridge_send.'

/** What the extension hands to `session.send()` when one or more messages arrive. */
export function deliveredText(msgs: Message[]): string {
  return batchText(msgs, copilotReply)
}
