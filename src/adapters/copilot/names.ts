import os from 'node:os'
import path from 'node:path'

/** Env var Copilot CLI sets in shell commands (and that the extension passes to the CLI). */
export const SESSION_ENV = 'COPILOT_AGENT_SESSION_ID'

export function copilotHome(env: NodeJS.ProcessEnv = process.env): string {
  return env['COPILOT_HOME'] || path.join(os.homedir(), '.copilot')
}
