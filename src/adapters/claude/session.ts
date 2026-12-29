import { z } from 'zod'
import { drainSession, type Drained } from '../../client/drain.js'
import { request, resolveName } from '../../client/index.js'
import { loadConfig, shouldAutoJoin } from '../../config.js'
import { sendGuide } from '../../format.js'
import { runHookCommand, type HookOptions } from '../../lib/hook.js'
import { logger } from '../../lib/log.js'
import { parseHookInput } from '../../lib/wire.js'
import type { BridgeConfig } from '../../schema.js'
import { socketText } from './format.js'
import { SESSION_ENV } from './names.js'
import { endpointFromEnv } from './socket.js'

/** Hard cap so a slow daemon never stalls Claude startup or exit. */
const HOOK_BUDGET_MS = 1500

const log = logger('claude-session')

const hook = (what: string): HookOptions => ({ budgetMs: HOOK_BUDGET_MS, log: msg => log(`${what} ${msg}`) })

const SessionInput = z
  .object({
    session_id: z.string().min(1).optional(),
    cwd: z.string().min(1).optional(),
    permission_mode: z.string().optional(),
  })
  .loose()

export interface SessionStartDeps {
  config: () => BridgeConfig
  endpoint: (env: NodeJS.ProcessEnv) => Record<string, string> | undefined
  join: (folder: string, session: string, endpoint: Record<string, string>) => Promise<string>
}

/**
 * Pure SessionStart decision: auto-joins the local bridge when enabled for `cwd`, unless the session
 * is in bypass-permissions mode or lacks a messaging socket. Returns hook JSON to print, or undefined.
 */
export async function sessionStartOutput(
  stdin: string,
  env: NodeJS.ProcessEnv,
  deps: SessionStartDeps,
): Promise<object | undefined> {
  const input = parseHookInput(stdin, SessionInput)
  if (!input) return undefined
  const { session_id, cwd, permission_mode } = input
  if (permission_mode === 'bypassPermissions') return undefined
  const folder = cwd ?? process.cwd()
  if (!shouldAutoJoin(deps.config(), folder)) return undefined
  const session = env[SESSION_ENV] ?? session_id
  const endpoint = deps.endpoint(env)
  if (!session || !endpoint) {
    log(`auto-join skipped: missing ${!session ? 'session id' : 'CLAUDE_CODE_MESSAGING_SOCKET'}.`)
    return undefined
  }
  const name = await deps.join(folder, session, endpoint)
  return {
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: `Auto-joined agent-bridge as "${name}". Messages from peers arrive directly in this session. Send with ${sendGuide(name)}. \`agent-bridge peers\` lists who is online.`,
    },
  }
}

/** Pure SessionEnd action: unbinds the session if a session id is present. */
export async function sessionEndAction(
  stdin: string,
  env: NodeJS.ProcessEnv,
  leave: (session: string) => Promise<void>,
): Promise<boolean> {
  const session = env[SESSION_ENV] ?? parseHookInput(stdin, SessionInput)?.session_id
  if (!session) return false
  await leave(session)
  return true
}

/** Claude Code SessionStart hook. Always exits 0; never blocks startup. */
export const runSessionStart = (): Promise<void> =>
  runHookCommand(async stdin => {
    const out = await sessionStartOutput(stdin, process.env, {
      config: loadConfig,
      endpoint: endpointFromEnv,
      join: async (folder, session, endpoint) => {
        const name = await resolveName({ folder }, 'claude', session, { folder })
        await request({ op: 'push', kind: 'claude', session, endpoint }, 'ok')
        return name
      },
    })
    return out ? { text: JSON.stringify(out) } : {}
  }, hook('auto-join'))

/** Claude Code SessionEnd hook. Releases the session binding without starting a stopped daemon. */
export const runSessionEnd = (): Promise<void> =>
  runHookCommand(async stdin => {
    await sessionEndAction(stdin, process.env, async session => {
      await request({ op: 'leave', session }, 'ok', { spawnDaemon: false })
    })
    return {}
  }, hook('auto-leave'))

/** Pure UserPromptSubmit drain: returns hook JSON + ack when queued (e.g. --no-wake) messages are waiting. */
export async function promptOutput(
  stdin: string,
  env: NodeJS.ProcessEnv,
  drain: (session: string) => Promise<Pick<Drained, 'msgs' | 'ack'>>,
): Promise<{ out?: object; ack?: () => Promise<void> }> {
  const session = env[SESSION_ENV] ?? parseHookInput(stdin, SessionInput)?.session_id
  if (!session) return {}
  const d = await drain(session).catch(() => undefined)
  if (!d || !d.msgs.length) return {}
  return {
    out: {
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext: socketText(d.msgs),
      },
    },
    ack: d.ack,
  }
}

/** Claude Code UserPromptSubmit hook. Drains queued (--no-wake) messages before the user's prompt. */
export const runPrompt = (): Promise<void> =>
  runHookCommand(async stdin => {
    const { out, ack } = await promptOutput(stdin, process.env, drainSession)
    return out ? { text: JSON.stringify(out), after: ack } : {}
  }, hook('prompt drain'))
