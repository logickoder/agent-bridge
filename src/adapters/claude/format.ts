import { batchText, isBridgeNotice, isRemote, messageHeader, PEER_NOTICE, remoteCaution, replyLine, sendGuide } from '../../format.js'
import type { Message } from '../../schema.js'

/** One monitor line per message: sender, recipient, text as JSON, and compact reply recipe. */
export function monitorLine(m: Message): string {
  const notice = isRemote(m) ? remoteCaution(m).replace(/\n/g, ' ') : isBridgeNotice(m) ? '' : PEER_NOTICE
  return [`${messageHeader(m)} ${JSON.stringify(m.text)}`, notice, replyLine(m)].filter(Boolean).join(' ')
}

/** One monitor line for a batch of messages. */
export function monitorBatch(msgs: Message[]): string {
  return msgs.map(monitorLine).join(' | ')
}

/** What the inbox socket (or UserPromptSubmit drain hook) delivers. */
export const socketText = (msgs: Message[]): string => batchText(msgs, replyLine)

/** What `join` prints for Claude after the name. */
export const joinedText = (name: string, pushed: boolean): string =>
  [
    pushed
      ? 'Messages from peers arrive in this session directly, as messages from another session.'
      : 'Messages from peers arrive as monitor events from the agent-bridge monitor.',
    `Send with ${sendGuide(name)}. Reply with the command each message shows. \`agent-bridge peers\` lists who is online.`,
  ].join('\n')

export const monitorNotice = (text: string): string => `[agent-bridge] ${text.replace(/\s+/g, ' ').trim()}`
