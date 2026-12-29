import os from 'node:os'
import path from 'node:path'

/** Env var the Pi extension passes to `agent-bridge` CLI commands. */
export const SESSION_ENV = 'PI_SESSION_ID'

export function piAgentDir(env: NodeJS.ProcessEnv = process.env): string {
  return env['PI_CODING_AGENT_DIR'] || path.join(os.homedir(), '.pi', 'agent')
}
