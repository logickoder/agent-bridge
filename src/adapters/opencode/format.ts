import { batchText } from '../../format.js'
import type { Message } from '../../schema.js'

/** What the plugin prompts into the session for one message or a batch. */
export const deliveredText = (msgs: Message[]): string =>
  batchText(msgs, m => `reply: bridge_send(to="${m.from}")`)

/** What `join` prints for opencode after the name. */
export const joinedText = (): string =>
  'Messages from peers arrive in this session directly. Send with the bridge_send tool. `agent-bridge peers` lists who is online.'
