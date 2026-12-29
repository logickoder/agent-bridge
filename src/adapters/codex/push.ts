import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { logger } from '../../lib/log.js'
import { onPath } from '../../lib/config.js'
import { probeConnect, runProcess, type Liveness, type RunResult } from '../../lib/process.js'
import type { Message } from '../../schema.js'
import { formatPushed } from './format.js'
import { codexHome, daemonSocketPath, SESSION_ENV, threadLocksDir } from './names.js'

/**
 * Direct delivery into a live Codex thread with `codex queue --thread <id> --message=<text> --resume`
 * (docs/agents/codex.md). No credentials travel in the endpoint, so it can be persisted across daemon restarts.
 */

const DELIVER_TIMEOUT_MS = 15_000
/** `codex queue --resume` prints this and still exits 0. */
const NOT_RESUMED = 'could not resume thread'

export type Run = (exe: string, args: string[], env: NodeJS.ProcessEnv) => Promise<RunResult>

/** The push endpoint from a Codex shell environment, when `CODEX_THREAD_ID` and `codex` are present. */
export function endpointFromEnv(
  env: NodeJS.ProcessEnv,
  find: (name: string) => string | undefined = name => onPath(name, env),
): Record<string, string> | undefined {
  const thread = env[SESSION_ENV]
  const codex = find('codex')
  if (!thread || !codex) return undefined
  const home = env['CODEX_HOME']
  return { thread, codex, ...(home ? { codexHome: home } : {}) }
}

const Endpoint = z.object({
  thread: z.string().min(1),
  codex: z.string().min(1),
  codexHome: z.string().min(1).optional(),
})

/** Delivers one message or a batch via `codex queue --resume`. Never goes through a shell. */
export const deliverWith =
  (run: Run, log: (msg: string) => void = logger('codex')) =>
  async (endpoint: Record<string, string>, msgs: Message[]): Promise<void> => {
    const ep = Endpoint.parse(endpoint)
    // The endpoint comes over the socket. Run only an absolute path to an executable named codex.
    if (!path.isAbsolute(ep.codex)) throw new Error(`push endpoint's codex must be an absolute path, got "${ep.codex}".`)
    if (path.basename(ep.codex) !== 'codex') throw new Error(`push delivery only runs codex, not "${ep.codex}".`)
    const env = ep.codexHome ? { ...process.env, CODEX_HOME: ep.codexHome } : { ...process.env }
    // Pass `--message=<text>` as one argv element so a message starting with `-` is never parsed as a flag.
    const args = ['queue', '--thread', ep.thread, `--message=${formatPushed(msgs)}`, '--resume']
    const { code, stderr } = await run(ep.codex, args, env)
    if (code !== 0) {
      const detail = stderr.trim()
      throw new Error(`codex queue failed: exit ${code}${detail ? `: ${detail}` : ''}.`)
    }
    // Codex kept the text and runs it when the thread is next opened. Failing here would send it a second time after
    // a rejoin. The liveness check takes the closed thread offline.
    if (stderr.includes(NOT_RESUMED)) log(`thread ${ep.thread} is not running. Codex delivers the message when it is next opened.`)
  }

export const deliver = deliverWith((exe, args, env) => runProcess(exe, args, env, DELIVER_TIMEOUT_MS))

export interface AliveDeps {
  connect: (sockPath: string) => Promise<Liveness>
  exists: (file: string) => boolean
}

/**
 * Whether Codex still has the thread loaded. The app-server is shared by every Codex session, so its socket only
 * proves that Codex runs. The thread's own lock file goes away about a minute after its TUI closes.
 */
export const aliveWith =
  (deps: AliveDeps) =>
  async (endpoint: Record<string, string>): Promise<Liveness> => {
    const parsed = Endpoint.safeParse(endpoint)
    if (!parsed.success) return 'gone'
    const { thread } = parsed.data
    const home = parsed.data.codexHome ?? codexHome()
    const server = await deps.connect(daemonSocketPath(home))
    if (server !== 'alive') return server
    const locks = threadLocksDir(home)
    if (deps.exists(path.join(locks, `${thread}.lock`))) return 'alive'
    // No folder at all: this Codex keeps its locks somewhere else, so a missing file proves nothing.
    return deps.exists(locks) ? 'gone' : 'unknown'
  }

export const alive = aliveWith({ connect: sockPath => probeConnect({ path: sockPath }), exists: fs.existsSync })
