import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { installSkill, JsonObject, readObject, removeMcpServer, removeSkill, setMcpServer, writeObject } from '../../lib/config.js'
import type { InstallContext } from '../types.js'

/** Key of our entry in agy's mcp_config.json and of our group in hooks.json. */
const GROUP = 'agent-bridge'
/** agy's own timeout for the hook command. The hook caps itself at 1.5s first. */
const HOOK_TIMEOUT_S = 3

const files = (ctx: InstallContext) => {
  const dir = ctx.env['AGY_CONFIG_DIR'] ?? path.join(os.homedir(), '.gemini', 'config')
  return {
    mcp: path.join(dir, 'mcp_config.json'),
    hooks: path.join(dir, 'hooks.json'),
    skillSrc: path.join(ctx.repo, 'src', 'adapters', 'agy', 'skill'),
    skillDst: path.join(dir, 'skills', 'bridge'),
  }
}

/** MCP entry, PreInvocation hook group and /bridge skill. Other entries in agy's config stay untouched. */
export function install(ctx: InstallContext): string[] {
  const f = files(ctx)
  setMcpServer(f.mcp, GROUP, { command: ctx.exe, args: ['mcp', 'agy'], disabled: false })

  const hooks = readObject(f.hooks, JsonObject) ?? {}
  hooks[GROUP] = {
    enabled: true,
    SessionStart: [{ type: 'command', command: `${ctx.exe} agy-session-start`, timeout: HOOK_TIMEOUT_S }],
    PreInvocation: [{ type: 'command', command: `${ctx.exe} agy-hook`, timeout: HOOK_TIMEOUT_S }],
  }
  writeObject(f.hooks, hooks)

  return [`agy mcp   ${f.mcp}`, `agy hook  ${f.hooks}`, installSkill(f.skillSrc, f.skillDst, 'agy skill')]
}

export function uninstall(ctx: InstallContext): string[] {
  const f = files(ctx)
  const done: string[] = []
  if (removeMcpServer(f.mcp, GROUP)) done.push(`removed agy mcp entry from ${f.mcp}`)

  const hooks = readObject(f.hooks, JsonObject)
  if (hooks?.[GROUP]) {
    const { [GROUP]: _removed, ...rest } = hooks
    if (Object.keys(rest).length) writeObject(f.hooks, rest)
    else fs.unlinkSync(f.hooks)
    done.push(`removed agy hook group from ${f.hooks}`)
  }

  return [...done, ...removeSkill(f.skillDst)]
}
