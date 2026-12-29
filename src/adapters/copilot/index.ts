import type { Adapter } from '../types.js'
import { SESSION_ENV } from './names.js'

// Modules load per command, like every adapter.

/**
 * GitHub Copilot CLI adapter (docs/agents/copilot.md).
 * Wake: the agent-bridge extension runs inside Copilot CLI (dormant until first bridge tool call).
 * After bridge_join it starts `agent-bridge copilot-stream` for the session and hands each message
 * to `session.send({ prompt })`, which wakes an idle session.
 * Identity: `session.sessionId` passed to the CLI as `COPILOT_AGENT_SESSION_ID`.
 */

export const copilot: Adapter = {
  kind: 'copilot',
  joinHint: 'GitHub Copilot CLI: ask it to join the bridge (calls bridge_join; needs `--experimental`).',
  sessionEnv: SESSION_ENV,
  joined: async () => (await import('./format.js')).joinedText(),
  serveMcp: async () => {
    throw new Error('copilot uses the agent-bridge extension, not an MCP server.')
  },
  commands: {
    'copilot-stream': {
      usage: 'copilot-stream                 copilot: extension stream, one JSON line per message for this session',
      run: async () => (await import('../../client/session-child.js')).runSessionStream((await import('./child.js')).CHILD),
    },
    'copilot-drain': {
      usage: 'copilot-drain [--ack id...]    copilot: extension turn-start fetch of queued --no-wake messages',
      run: async args => (await import('../../client/session-child.js')).runSessionDrain((await import('./child.js')).CHILD, args),
    },
  },
  install: async ctx => (await import('./install.js')).install(ctx),
  uninstall: async ctx => (await import('./install.js')).uninstall(ctx),
}
