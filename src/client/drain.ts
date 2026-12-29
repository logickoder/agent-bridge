import type { Message } from '../schema.js'
import { request } from './index.js'

/** A session's queued messages, and how to remove them from the queue once they are shown. */
export interface Drained {
  msgs: Message[]
  /** The daemon has no push endpoint for this session. Agents that push should run join again. */
  rejoin: boolean
  ack: () => Promise<void>
}

/** Fetches a session's queued messages for a hook. Never starts a stopped daemon. */
export async function drainSession(session: string): Promise<Drained> {
  const { msgs, rejoin } = await request({ op: 'drain', session }, 'drained', { spawnDaemon: false })
  return { msgs, rejoin, ack: () => ackDrained(session, msgs.map(m => m.id)) }
}

export async function ackDrained(session: string, ids: string[]): Promise<void> {
  await request({ op: 'ack-drained', session, ids }, 'ok', { spawnDaemon: false })
}
