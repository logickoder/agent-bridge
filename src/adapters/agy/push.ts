import path from 'node:path'
import { z } from 'zod'
import type { Message } from '../../schema.js'
import { onPath } from '../../lib/config.js'
import { probeConnect, runProcess, type Liveness } from '../../lib/process.js'
import { formatPushed } from './format.js'
import { SESSION_ENV } from './names.js'

/**
 * Direct delivery into a live agy conversation with `agy agentapi send-message` (docs/agents/antigravity.md, finding 8). It wakes an
 * idle agy. Undocumented, so the listener and the hook stay as fallbacks. agy sets the address and CSRF token
 * in run_command's environment; `join` captures them, and the daemon keeps them in memory only.
 */

const DELIVER_TIMEOUT_MS = 10_000

export type Run = (exe: string, args: string[], env: NodeJS.ProcessEnv) => Promise<{ code: number | null; stdout: string }>

/** The push endpoint for this agy conversation, if run_command's environment has everything agentapi needs. */
export function endpointFromEnv(
  env: NodeJS.ProcessEnv,
  find: (name: string) => string | undefined = name => onPath(name, env),
): Record<string, string> | undefined {
  const address = env['ANTIGRAVITY_LS_ADDRESS']
  const token = env['ANTIGRAVITY_CSRF_TOKEN']
  const conversation = env[SESSION_ENV]
  const agy = find('agy')
  if (!address || !token || !conversation || !agy) return undefined
  return { address, token, conversation, agy }
}

const Endpoint = z.object({ address: z.string(), token: z.string(), conversation: z.string(), agy: z.string() })
const AgentApiOutput = z.object({ error: z.string().optional() }).loose()

/** Delivers one message or a batch. The token travels in the child's environment, never in its arguments. */
export const deliverWith =
  (run: Run) =>
  async (endpoint: Record<string, string>, msgs: Message[]): Promise<void> => {
    const ep = Endpoint.parse(endpoint)
    // The endpoint comes over the socket. Run only an absolute path to an executable named agy.
    if (!path.isAbsolute(ep.agy)) throw new Error(`push endpoint's agy must be an absolute path, got "${ep.agy}".`)
    if (path.basename(ep.agy) !== 'agy') throw new Error(`push delivery only runs agy, not "${ep.agy}".`)
    const env = { ...process.env, ANTIGRAVITY_LS_ADDRESS: ep.address, ANTIGRAVITY_CSRF_TOKEN: ep.token }
    const { code, stdout } = await run(ep.agy, ['agentapi', 'send-message', ep.conversation, formatPushed(msgs)], env)
    if (code !== 0) throw new Error(`agy agentapi send-message failed: exit ${code}.`)
    let parsed: unknown
    try {
      parsed = JSON.parse(stdout)
    } catch {
      throw new Error('agy agentapi send-message printed no JSON. Its interface may have changed.')
    }
    const out = AgentApiOutput.safeParse(parsed)
    if (out.success && out.data.error) throw new Error(`agy agentapi send-message: ${out.data.error}`)
  }

export const deliver = deliverWith((exe, args, env) => runProcess(exe, args, env, DELIVER_TIMEOUT_MS))

/** Parses `host:port` (including IPv6 `[::1]:port`) from `ANTIGRAVITY_LS_ADDRESS`. */
export function parseAddress(address: string): { host: string; port: number } | undefined {
  const m = /^(?:\[([^\]]+)\]|([^:]+)):(\d+)$/.exec(address.trim())
  if (!m) return undefined
  const host = m[1] ?? m[2]
  const port = Number(m[3])
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return undefined
  return { host, port }
}

export type ProbeConnect = (host: string, port: number) => Promise<Liveness>

/** Whether the session's local agentapi port still accepts connections. Never persists credentials. */
export const aliveWith =
  (connect: ProbeConnect) =>
  async (endpoint: Record<string, string>): Promise<Liveness> => {
    const addr = endpoint['address']
    const parsed = addr ? parseAddress(addr) : undefined
    if (!parsed) return 'gone'
    return connect(parsed.host, parsed.port)
  }

export const alive = aliveWith((host, port) => probeConnect({ host, port }))
