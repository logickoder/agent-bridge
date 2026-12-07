import { request } from '../../client/index.js'
import { writeLine } from '../../lib/wire.js'
import { deliveredText } from './format.js'
import { SESSION_ENV } from './names.js'

/**
 * The plugin's turn-start fetch: prints the session's queued (--no-wake) messages as one JSON line,
 * `{"text":...,"ids":[...]}`, or nothing when none wait. They stay queued until `opencode-drain --ack <id>...`,
 * which the plugin runs once opencode has taken the text, so a failed hand-off loses nothing.
 */
export async function runDrain(args: string[], env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const session = env[SESSION_ENV]
  if (!session) throw new Error(`no ${SESSION_ENV}. The agent-bridge plugin runs this; it is not meant to run by hand.`)
  if (args[0] === '--ack') {
    const ids = args.slice(1)
    if (ids.length) await request({ op: 'ack-drained', session, ids }, 'ok', { spawnDaemon: false })
    return
  }
  const { msgs } = await request({ op: 'drain', session }, 'drained', { spawnDaemon: false })
  if (!msgs.length) return
  await new Promise<void>(resolve => writeLine(process.stdout, { text: deliveredText(msgs), ids: msgs.map(m => m.id) }, resolve))
}
