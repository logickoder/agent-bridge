import { z } from 'zod'
import { drainSession, type Drained } from '../../client/drain.js'
import { toError } from '../../lib/errors.js'
import { runHookCommand } from '../../lib/hook.js'
import { logger } from '../../lib/log.js'
import { parseHookInput } from '../../lib/wire.js'
import { formatDrained } from './format.js'
import { SESSION_ENV } from './names.js'

/** Hard cap so a slow or missing daemon never stalls Kiro. */
const HOOK_BUDGET_MS = 1500

const log = logger('kiro-hook')

const HookInput = z
  .object({
    session_id: z.string().min(1).optional(),
    sessionId: z.string().min(1).optional(),
  })
  .loose()

export interface HookResult {
  text: string
  ack?: () => Promise<void>
}

/** Resolves Kiro's session id from hook stdin JSON or `KIRO_SESSION_ID` env, then drains queued messages. Never throws. */
export async function hookOutput(
  stdin: string,
  env: NodeJS.ProcessEnv,
  drain: (session: string) => Promise<Pick<Drained, 'msgs' | 'ack'>>,
): Promise<HookResult> {
  const input = parseHookInput(stdin, HookInput)
  const session = input?.session_id ?? input?.sessionId ?? env[SESSION_ENV]
  if (!session) return { text: '' }
  const d = await drain(session).catch((err: unknown) => {
    log(`drain failed: ${toError(err).message}`)
    return undefined
  })
  if (!d || !d.msgs.length) return { text: '' }
  return { text: formatDrained(d.msgs), ack: d.ack }
}

/**
 * Kiro `UserPromptSubmit` hook. Prints queued messages to stdout so Kiro adds them as turn context,
 * then acks them. Fails open (empty stdout, exit 0) on any error or timeout.
 */
export const runHook = (): Promise<void> =>
  runHookCommand(async stdin => {
    const { text, ack } = await hookOutput(stdin, process.env, drainSession)
    return text ? { text, after: ack } : {}
  }, { budgetMs: HOOK_BUDGET_MS, log })
