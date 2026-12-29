import { z } from 'zod'
import type { BridgeConfig } from '../../schema.js'
import { drainSession, type Drained } from '../../client/drain.js'
import { request } from '../../client/index.js'
import { loadConfig, shouldAutoJoin } from '../../config.js'
import { formatDrained } from './format.js'
import { toError } from '../../lib/errors.js'
import { runHookCommand, type HookOptions } from '../../lib/hook.js'
import { logger } from '../../lib/log.js'
import { parseHookInput } from '../../lib/wire.js'
import { sessionTag } from '../../names.js'

/** Hard cap so a slow or missing daemon never stalls agy. */
const HOOK_BUDGET_MS = 1500

const log = logger('hook')

const HOOK: HookOptions = { budgetMs: HOOK_BUDGET_MS, log, fallback: '{}' }

const REJOIN =
  '[agent-bridge] Direct delivery to this session is off (the bridge daemon restarted). Run `agent-bridge join --kind agy` in the foreground to restore it, then carry on with what the user asked.'

const AUTO_JOIN =
  '[agent-bridge] Auto-join is enabled. Run `agent-bridge join --kind agy` once in the foreground to join the local bridge, then carry on with what the user asked.'

const HookInput = z
  .object({
    conversationId: z.string().min(1).optional(),
    cwd: z.string().min(1).optional(),
    workspacePaths: z.array(z.string().min(1)).optional(),
  })
  .loose()

export interface HookResult {
  out: object
  /** Present when the output carries messages. Call only after the output is written. */
  ack?: () => Promise<void>
}

/** What the hook prints for a given stdin and daemon. Never throws. */
export async function hookOutput(stdin: string, drain: (session: string) => Promise<Drained>): Promise<HookResult> {
  let input: unknown
  try {
    input = JSON.parse(stdin)
  } catch {
    return { out: {} }
  }
  const parsed = HookInput.safeParse(input)
  const session = parsed.success ? parsed.data.conversationId : undefined
  if (!session) return { out: {} }
  const d = await drain(session).catch((err: unknown) => {
    // Fail open: agy must keep running. Log to stderr and inject nothing.
    log(`drain failed: ${toError(err).message}`)
    return undefined
  })
  if (!d) return { out: {} }
  const parts = [d.msgs.length ? formatDrained(d.msgs) : '', d.rejoin ? REJOIN : ''].filter(Boolean)
  if (!parts.length) return { out: {} }
  return { out: { injectSteps: [{ userMessage: parts.join('\n\n') }] }, ...(d.msgs.length ? { ack: d.ack } : {}) }
}

/**
 * agy PreInvocation hook. Must never stall agy: hard time cap, `{}` on any failure.
 * Messages leave the queue only after they are printed. If the cap hits first, they stay queued.
 */
export const runHook = (): Promise<void> =>
  runHookCommand(async stdin => {
    const { out, ack } = await hookOutput(stdin, drainSession)
    return { text: JSON.stringify(out), after: ack }
  }, HOOK)

/** What SessionStart prints for a given stdin, config, and online check. Never throws. */
export async function sessionStartOutput(
  stdin: string,
  deps: { config: () => BridgeConfig; isOnline: (session: string) => Promise<boolean> },
): Promise<object> {
  const input = parseHookInput(stdin, HookInput)
  if (!input?.conversationId) return {}
  const folder = input.cwd ?? input.workspacePaths?.[0]
  if (!shouldAutoJoin(deps.config(), folder)) return {}
  const online = await deps.isOnline(input.conversationId).catch(() => false)
  if (online) return {}
  return { injectSteps: [{ userMessage: AUTO_JOIN }] }
}

/**
 * agy SessionStart hook. Asks agy to run `join --kind agy` once when auto-join is enabled for this folder.
 * Hooks do not receive ANTIGRAVITY_LS_ADDRESS or ANTIGRAVITY_CSRF_TOKEN, so join must run via run_command.
 */
export const runSessionStart = (): Promise<void> =>
  runHookCommand(async stdin => {
    const out = await sessionStartOutput(stdin, {
      config: loadConfig,
      isOnline: async session => {
        const { peers } = await request({ op: 'status' }, 'status', { spawnDaemon: false })
        const tag = sessionTag(session)
        return peers.some(p => p.session === tag && p.online)
      },
    })
    return { text: JSON.stringify(out) }
  }, HOOK)
