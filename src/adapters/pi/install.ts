import path from 'node:path'
import { removeCopy, replaceCopy } from '../../lib/config.js'
import type { InstallContext } from '../types.js'
import { piAgentDir } from './names.js'

// Pi loads `.ts` files in ~/.pi/agent/extensions/ directly with no build step.

const EXT_FILE = 'agent-bridge.ts'
const SRC = path.join('src', 'adapters', 'pi', 'extension', EXT_FILE)

const extDst = (ctx: InstallContext): string => path.join(piAgentDir(ctx.env), 'extensions', EXT_FILE)

export function install(ctx: InstallContext): string[] {
  const dst = extDst(ctx)
  replaceCopy(path.join(ctx.repo, SRC), dst)
  return [`pi        ext ${dst}`]
}

export function uninstall(ctx: InstallContext): string[] {
  return removeCopy(extDst(ctx))
}
