import os from 'node:os'
import path from 'node:path'

/** Env var Codex sets for shell commands inside a session. */
export const SESSION_ENV = 'CODEX_THREAD_ID'

export function codexHome(env: NodeJS.ProcessEnv = process.env): string {
  return env['CODEX_HOME'] || path.join(os.homedir(), '.codex')
}

/** Codex holds `<thread>.lock` here while it has the thread loaded (docs/agents/codex.md, finding 7). */
export function threadLocksDir(home: string): string {
  return path.join(home, 'thread-writer-locks')
}

export function daemonSocketPath(home: string): string {
  return path.join(home, 'app-server-control', 'app-server-control.sock')
}
