import type { Adapter } from '../types.js'
import { SESSION_ENV } from './names.js'

// Modules load per command, like every adapter.

/**
 * Codex CLI adapter (docs/agents/codex.md).
 * Wake: `join` registers `{ thread, codex }` and the daemon pushes each message into the live thread
 * with `codex queue --thread <id> --message=<text> --resume`. Endpoints hold no credentials and persist.
 * Identity: Codex sets `CODEX_THREAD_ID` in shell commands. Because seatbelt blocks shell access to
 * `bridge.sock`, the MCP server exposes `join` and `leave` alongside `send` and `peers`.
 */

export const codex: Adapter = {
  kind: 'codex',
  joinHint: 'Codex CLI: ask it to join the bridge or invoke the `bridge` skill.',
  sessionEnv: SESSION_ENV,
  joined: async (name, pushed) => (await import('./format.js')).joinedText(name, pushed),
  persistEndpoint: true,
  noTurnStartFetch: true,
  alive: async endpoint => (await import('./push.js')).alive(endpoint),
  pushEndpoint: async env => (await import('./push.js')).endpointFromEnv(env),
  deliver: async (endpoint, msgs) => (await import('./push.js')).deliver(endpoint, msgs),
  serveMcp: async () => (await import('./mcp.js')).serveCodexMcp(),
  commands: {},
  install: async ctx => (await import('./install.js')).install(ctx),
  uninstall: async ctx => (await import('./install.js')).uninstall(ctx),
}
