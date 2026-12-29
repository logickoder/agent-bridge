import type { Adapter } from '../types.js'
import { SESSION_ENV } from './names.js'

// Modules load per command, like every adapter.

/**
 * Kiro CLI adapter (docs/agents/kiro.md).
 * Limitation: Kiro CLI V3 has no native live-session push/wake API. Kiro can send anytime via shell or MCP,
 * and receives queued messages on the next user turn via the `UserPromptSubmit` hook (`kiro-hook`).
 * Identity: Kiro exports `KIRO_SESSION_ID` (`sess_<uuid>`) in shell commands and hooks.
 */

export const kiro: Adapter = {
  kind: 'kiro',
  joinHint: 'Kiro CLI: type `/bridge [name]` (no idle wake; queued messages arrive on your next turn).',
  sessionEnv: SESSION_ENV,
  queueOnly: true,
  joined: async name => (await import('./format.js')).joinedText(name),
  serveMcp: async () => (await import('./mcp.js')).serveKiroMcp(),
  commands: {
    'kiro-hook': {
      usage: 'kiro-hook                      kiro UserPromptSubmit hook, drains queued messages',
      run: async () => (await import('./hook.js')).runHook(),
    },
  },
  install: async ctx => (await import('./install.js')).install(ctx),
  uninstall: async ctx => (await import('./install.js')).uninstall(ctx),
}
