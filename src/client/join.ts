import { formatPeers } from '../format.js'
import { toError } from '../lib/errors.js'
import type { PeerKind } from '../schema.js'
import { request, resolveName } from './index.js'

export interface JoinOptions {
  kind: PeerKind
  session: string | undefined
  /** Omit for the automatic folder name. */
  name?: string | undefined
  take: boolean
  folder: string
  /** The session's direct-delivery endpoint, if it has one. Looked up after the name is claimed. */
  endpoint: () => Promise<Record<string, string> | undefined>
  /** The adapter's text after the name. */
  joined: (name: string, pushed: boolean) => string | Promise<string>
}

/**
 * Claims a name, registers direct delivery when there is an endpoint, and returns the reply. Shared by the CLI and
 * adapters that join over MCP: plugins parse the `Joined agent-bridge as "<name>"` line, so it has one writer.
 */
export async function joinBridge(o: JoinOptions): Promise<string> {
  const identity = o.name === undefined ? { folder: o.folder } : { name: o.name }
  const name = await resolveName(identity, o.kind, o.session, { take: o.take, folder: o.folder })
  const endpoint = o.session ? await o.endpoint() : undefined
  let pushed = false
  let note = ''
  if (o.session && endpoint) {
    try {
      await request({ op: 'push', kind: o.kind, session: o.session, endpoint }, 'ok')
      pushed = true
    } catch (err) {
      note = `\nDirect delivery not registered: ${toError(err).message}`
    }
  }
  const { peers } = await request({ op: 'status' }, 'status')
  return `Joined agent-bridge as "${name}".\n${await o.joined(name, pushed)}${note}\n${formatPeers(peers, { self: name, folder: o.folder })}`
}
