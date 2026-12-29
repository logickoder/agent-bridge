import { spawn } from 'node:child_process'
import net from 'node:net'
import { errnoCode } from './errors.js'

export interface RunResult {
  code: number | null
  stdout: string
  stderr: string
}

/** Runs a program without a shell and collects its output. Rejects only when it cannot start. */
export const runProcess = (exe: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number): Promise<RunResult> =>
  new Promise((resolve, reject) => {
    const child = spawn(exe, args, { env, stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      stdout += d
    })
    child.stderr.setEncoding('utf8').on('data', (d: string) => {
      stderr += d
    })
    child.on('error', reject)
    child.on('close', code => resolve({ code, stdout, stderr }))
  })

/**
 * What a liveness check found. `gone` needs proof (nothing listens there any more). A check that timed out or
 * failed some other way is `unknown`: a machine waking from sleep looks the same as a hung process.
 */
export type Liveness = 'alive' | 'gone' | 'unknown'

/** Errors that prove nothing listens at a local address. Any other failure leaves the question open. */
const NO_LISTENER = new Set(['ECONNREFUSED', 'ENOENT'])

export const livenessOfError = (err: unknown): Liveness => (NO_LISTENER.has(errnoCode(err) ?? '') ? 'gone' : 'unknown')

const CONNECT_TIMEOUT_MS = 1_500

/** Whether something accepts connections at a local port or Unix socket. */
export const probeConnect = (target: net.NetConnectOpts): Promise<Liveness> =>
  new Promise(resolve => {
    const sock = net.createConnection(target)
    const done = (found: Liveness) => {
      clearTimeout(timer)
      sock.destroy()
      resolve(found)
    }
    const timer = setTimeout(() => done('unknown'), CONNECT_TIMEOUT_MS)
    sock.once('connect', () => done('alive'))
    sock.once('error', err => done(livenessOfError(err)))
  })
