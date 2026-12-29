import type { Adapter } from '../types.js'
import { SESSION_ENV } from './names.js'

// Modules load per command, like every adapter.

/**
 * Pi coding agent adapter (docs/agents/pi.md).
 * Wake: the standalone extension in `~/.pi/agent/extensions/agent-bridge.ts` spawns `agent-bridge pi-stream`
 * after joining and calls `pi.sendUserMessage()` (or `deliverAs: 'followUp'` when busy), waking an idle session.
 * Identity: `ctx.sessionManager.getSessionId()` passed to the CLI as `PI_SESSION_ID`.
 */

export const pi: Adapter = {
  kind: 'pi',
  joinHint: 'Pi: type `/bridge [name]` or ask it to join the bridge (calls bridge_join).',
  sessionEnv: SESSION_ENV,
  joined: async () => (await import('./format.js')).joinedText(),
  serveMcp: async () => {
    throw new Error('pi uses the agent-bridge extension, not an MCP server.')
  },
  commands: {
    'pi-stream': {
      usage: 'pi-stream                      pi: extension stream, one JSON line per message for this session',
      run: async () => (await import('../../client/session-child.js')).runSessionStream((await import('./child.js')).CHILD),
    },
    'pi-drain': {
      usage: 'pi-drain [--ack id...]         pi: extension turn-start fetch of queued --no-wake messages',
      run: async args => (await import('../../client/session-child.js')).runSessionDrain((await import('./child.js')).CHILD, args),
    },
  },
  install: async ctx => (await import('./install.js')).install(ctx),
  uninstall: async ctx => (await import('./install.js')).uninstall(ctx),
}
