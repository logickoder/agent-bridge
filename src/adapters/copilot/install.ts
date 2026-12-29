import path from 'node:path'
import { removeCopy, replaceCopy } from '../../lib/config.js'
import type { InstallContext } from '../types.js'
import { copilotHome } from './names.js'

const files = (ctx: InstallContext) => {
  const dir = copilotHome(ctx.env)
  return {
    extSrc: path.join(ctx.repo, 'src', 'adapters', 'copilot', 'extension'),
    extDst: path.join(dir, 'extensions', 'agent-bridge'),
  }
}

/** Copies the standalone Copilot CLI extension (extension.json + extension.mjs). Idempotent. */
export function install(ctx: InstallContext): string[] {
  const f = files(ctx)
  replaceCopy(f.extSrc, f.extDst)
  return [`copilot   ext ${f.extDst} (enable with --experimental or /settings experimental on)`]
}

export function uninstall(ctx: InstallContext): string[] {
  return removeCopy(files(ctx).extDst)
}
