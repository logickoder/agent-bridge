import os from 'node:os'
import path from 'node:path'
import { removeCopy, replaceCopy } from '../../lib/config.js'
import type { InstallContext } from '../types.js'

// opencode loads every file in ~/.config/opencode/plugins/ at startup. install copies the built plugin there.

const PLUGIN_FILE = 'agent-bridge.js'
const BUILT = path.join('dist', 'adapters', 'opencode', 'plugin', PLUGIN_FILE)

const pluginDst = (ctx: InstallContext): string =>
  path.join(ctx.env['OPENCODE_CONFIG_DIR'] ?? path.join(os.homedir(), '.config', 'opencode'), 'plugins', PLUGIN_FILE)

export function install(ctx: InstallContext): string[] {
  const dst = pluginDst(ctx)
  replaceCopy(path.join(ctx.repo, BUILT), dst)
  return [`opencode  plugin ${dst} (restart opencode to load it)`]
}

export function uninstall(ctx: InstallContext): string[] {
  return removeCopy(pluginDst(ctx))
}
