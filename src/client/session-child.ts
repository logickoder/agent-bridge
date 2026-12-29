import { endCode, endText } from '../format.js'
import { writeLine } from '../lib/wire.js'
import type { Message, PeerKind } from '../schema.js'
import { ackDrained, drainSession } from './drain.js'
import { streamListen } from './index.js'

/** What an in-process plugin or extension's child commands need from their adapter. */
export interface SessionChild {
  kind: PeerKind
  /** Env var the host passes the session id in. */
  sessionEnv: string
  /** What starts the child, for the error when someone runs it by hand: `plugin` or `extension`. */
  host: string
  /** Text the host hands to its session for one message or a batch. */
  render: (msgs: Message[]) => string
}

const missingSession = (c: SessionChild, verb: string): string =>
  `no ${c.sessionEnv}. The agent-bridge ${c.host} ${verb} this; it is not meant to run by hand.`

/** One JSON line, then exit. */
const finish = (text: string, code: number): void => {
  writeLine(process.stdout, { type: 'notice', text: `[agent-bridge] ${text}` }, () => process.exit(code))
}

/**
 * The stream child: listens on whatever name the session holds and prints one JSON line per delivery,
 * `{"type":"message","text":...}`. The host prompts each into the session. Exits when stdin closes, which
 * happens when the host exits.
 */
export function runSessionStream(c: SessionChild, env: NodeJS.ProcessEnv = process.env): void {
  const session = env[c.sessionEnv]
  if (!session) return finish(missingSession(c, 'starts'), 1)
  process.stdin.on('end', () => process.exit(0))
  process.stdin.resume()
  streamListen(
    { op: 'listen', kind: c.kind, session, stream: true },
    {
      write: msgs => new Promise(resolve => writeLine(process.stdout, { type: 'message', text: c.render(msgs) }, resolve)),
      end: e => finish(endText(e), endCode(e)),
    },
  )
}

/**
 * The turn-start fetch: prints the session's queued (--no-wake) messages as one JSON line,
 * `{"text":...,"ids":[...]}`, or nothing when none wait. They stay queued until `--ack <id>...`, which the host
 * runs once its session has taken the text, so a failed hand-off loses nothing.
 */
export async function runSessionDrain(c: SessionChild, args: string[], env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const session = env[c.sessionEnv]
  if (!session) throw new Error(missingSession(c, 'runs'))
  if (args[0] === '--ack') {
    const ids = args.slice(1)
    if (ids.length) await ackDrained(session, ids)
    return
  }
  const { msgs } = await drainSession(session)
  if (!msgs.length) return
  await new Promise<void>(resolve => writeLine(process.stdout, { text: c.render(msgs), ids: msgs.map(m => m.id) }, resolve))
}
