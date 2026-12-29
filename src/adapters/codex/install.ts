import fs from 'node:fs'
import path from 'node:path'
import { installSkill, removeSkill, writeText } from '../../lib/config.js'
import type { InstallContext } from '../types.js'
import { stripCodexMcpToml, upsertCodexMcpToml } from './config-toml.js'
import { codexHome } from './names.js'

const files = (ctx: InstallContext) => {
  const dir = codexHome(ctx.env)
  return {
    config: path.join(dir, 'config.toml'),
    skillSrc: path.join(ctx.repo, 'src', 'adapters', 'codex', 'skill'),
    skillDst: path.join(dir, 'skills', 'bridge'),
  }
}

/** Registers `agent-bridge mcp codex` in `~/.codex/config.toml` and copies the `/bridge` skill. Idempotent. */
export function install(ctx: InstallContext): string[] {
  const f = files(ctx)
  const existing = fs.existsSync(f.config) ? fs.readFileSync(f.config, 'utf8') : ''
  writeText(f.config, upsertCodexMcpToml(existing, ctx.exe))
  return [`codex mcp   ${f.config}`, installSkill(f.skillSrc, f.skillDst, 'codex skill')]
}

export function uninstall(ctx: InstallContext): string[] {
  const f = files(ctx)
  const done: string[] = []
  if (fs.existsSync(f.config)) {
    const existing = fs.readFileSync(f.config, 'utf8')
    const { text, found } = stripCodexMcpToml(existing)
    if (found) {
      writeText(f.config, text)
      done.push(`removed codex mcp entry from ${f.config}`)
    }
  }
  return [...done, ...removeSkill(f.skillDst)]
}
