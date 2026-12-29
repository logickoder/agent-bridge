import os from 'node:os'
import path from 'node:path'

/** Env var Kiro CLI sets in shell commands. */
export const SESSION_ENV = 'KIRO_SESSION_ID'

export function kiroHome(env: NodeJS.ProcessEnv = process.env): string {
  return env['KIRO_HOME'] || path.join(os.homedir(), '.kiro')
}
