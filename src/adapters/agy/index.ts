import { peerName, takeFlag } from '../../lib/args.js'
import type { Adapter } from '../types.js'
import { SESSION_ENV } from './names.js'

// Modules load per command: the hook runs on every agy model call and must not load the rest.

/**
 * agy (Antigravity CLI) adapter.
 * Wake: `join` registers agy's agentapi endpoint and the daemon pushes each message into the conversation
 * with `agy agentapi send-message`, which wakes an idle agy. Fallbacks: a background `listen` whose exit
 * wakes agy, and a PreInvocation hook that injects queued messages at the next model call.
 * Identity: agy sets ANTIGRAVITY_CONVERSATION_ID in run_command's environment, and hooks receive the
 * same id as `conversationId`. That ties a peer name to one agy session. `join --kind agy` binds a name
 * to it: the one given, or `<folder>-agy[-n]`.
 */

export const agy: Adapter = {
  kind: 'agy',
  joinHint: 'Antigravity: type `/bridge [name]`.',
  sessionEnv: SESSION_ENV,
  joined: async (name, pushed) => (await import('./format.js')).joinedText(name, pushed),
  // Never set persistEndpoint: agy endpoints carry a CSRF token and stay in daemon memory only.
  alive: async endpoint => (await import('./push.js')).alive(endpoint),
  pushEndpoint: async env => (await import('./push.js')).endpointFromEnv(env),
  deliver: async (endpoint, msgs) => (await import('./push.js')).deliver(endpoint, msgs),
  serveMcp: async () => (await import('./mcp.js')).serveAgyMcp(),
  commands: {
    listen: {
      usage: 'listen --as <name>             agy: wait for one message, print it, exit',
      run: async args => {
        const flag = takeFlag(args, '--as')
        if (flag === undefined) throw new Error('listen needs --as <name>. Run `agent-bridge join --kind agy` first; it prints the name.')
        const as = peerName(flag, '--as')
        const session = takeFlag(args, '--session') ?? process.env[SESSION_ENV]
        ;(await import('./listen.js')).listen(as, session)
      },
    },
    'agy-hook': {
      usage: 'agy-hook                       agy PreInvocation hook',
      run: async () => (await import('./hook.js')).runHook(),
    },
    'agy-session-start': {
      usage: 'agy-session-start              agy SessionStart hook, asks agy to join when auto-join is on',
      run: async () => (await import('./hook.js')).runSessionStart(),
    },
  },
  install: async ctx => (await import('./install.js')).install(ctx),
  uninstall: async ctx => (await import('./install.js')).uninstall(ctx),
}
