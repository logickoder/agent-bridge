import path from 'node:path'
import { installSkill, removeCopy, removeMcpServer, removeSkill, setMcpServer, writeObject } from '../../lib/config.js'
import { SERVER_NAME } from '../../mcp/identity.js'
import type { InstallContext } from '../types.js'
import { kiroHome } from './names.js'

const files = (ctx: InstallContext) => {
  const dir = kiroHome(ctx.env)
  return {
    mcp: path.join(dir, 'settings', 'mcp.json'),
    hook: path.join(dir, 'hooks', 'agent-bridge.json'),
    skillSrc: path.join(ctx.repo, 'src', 'adapters', 'kiro', 'skill'),
    skillDst: path.join(dir, 'skills', 'bridge'),
  }
}

/** Registers Kiro global MCP entry, standalone UserPromptSubmit hook file, and /bridge skill. Idempotent. */
export function install(ctx: InstallContext): string[] {
  const f = files(ctx)
  setMcpServer(f.mcp, SERVER_NAME, { command: ctx.exe, args: ['mcp', 'kiro'] })

  writeObject(f.hook, {
    version: 'v1',
    hooks: [
      {
        name: 'agent-bridge-drain',
        trigger: 'UserPromptSubmit',
        action: {
          type: 'command',
          command: `${ctx.exe} kiro-hook`,
        },
      },
    ],
  })

  return [`kiro mcp   ${f.mcp}`, `kiro hook  ${f.hook}`, installSkill(f.skillSrc, f.skillDst, 'kiro skill')]
}

export function uninstall(ctx: InstallContext): string[] {
  const f = files(ctx)
  return [
    ...(removeMcpServer(f.mcp, SERVER_NAME) ? [`removed kiro mcp entry from ${f.mcp}`] : []),
    ...removeCopy(f.hook),
    ...removeSkill(f.skillDst),
  ]
}
