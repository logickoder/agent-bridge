import { batchText, guardedReply, replyLine, sendGuide } from '../../format.js'
import type { Message } from '../../schema.js'

const kiroReply = (m: Message): string => guardedReply(m, replyLine(m), '`agent-bridge peers`')

export const sendHint = (as: string): string => `Send with shell: ${sendGuide(as)}.`

/** What `join` prints for Kiro CLI after the name. Spells out the no-idle-wake limitation plainly. */
export const joinedText = (name: string): string =>
  [
    'Limitation: Kiro CLI has no idle-session wake API. Incoming messages queue and arrive on your next user turn via the UserPromptSubmit hook.',
    sendHint(name),
  ].join('\n')

/** What the UserPromptSubmit hook prints to stdout for Kiro to include as context. */
export function formatDrained(msgs: Message[]): string {
  return batchText(msgs, kiroReply)
}
