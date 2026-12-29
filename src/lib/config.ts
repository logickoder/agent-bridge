import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { errnoCode } from './errors.js'
import { readJson } from './json-file.js'

// Helpers for editing other tools' config files without touching entries we do not own.

export const JsonObject = z.record(z.string(), z.unknown())
export type JsonObject = z.infer<typeof JsonObject>

/** Reads another tool's config. Missing: undefined. Invalid: a readable error, never a silent overwrite. */
export function readObject<S extends z.ZodType<JsonObject>>(file: string, schema: S): z.infer<S> | undefined {
  const read = readJson(file, schema)
  if (read.status === 'missing') return undefined
  if (read.status === 'invalid') throw new Error(`${file} ${read.reason}. Fix or move it, then rerun.`)
  return read.value
}

export function writeObject(file: string, data: JsonObject): void {
  writeText(file, `${JSON.stringify(data, null, 2)}\n`)
}

/** Points `dst` at `src`. Replaces an existing symlink, refuses to replace a real file. */
export function linkBin(dst: string, src: string): void {
  let current: string | undefined
  try {
    current = fs.readlinkSync(dst)
  } catch (err) {
    const code = errnoCode(err)
    if (code === 'EINVAL') throw new Error(`${dst} exists and is not a symlink. Remove it, then rerun.`)
    if (code !== 'ENOENT') throw err
  }
  if (current === src) return
  if (current !== undefined) fs.unlinkSync(dst)
  fs.mkdirSync(path.dirname(dst), { recursive: true })
  fs.symlinkSync(src, dst)
}

/** Removes `dst` only if it is our symlink to `src`. Returns whether it did. */
export function unlinkBin(dst: string, src: string): boolean {
  let target: string | undefined
  try {
    target = fs.readlinkSync(dst)
  } catch {
    return false
  }
  if (target !== src) return false
  fs.unlinkSync(dst)
  return true
}

/** First executable `name` on PATH. */
export function onPath(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  for (const dir of (env['PATH'] ?? '').split(path.delimiter)) {
    if (!dir) continue
    const file = path.join(dir, name)
    try {
      fs.accessSync(file, fs.constants.X_OK)
      return file
    } catch {
      // not here
    }
  }
  return undefined
}

const McpConfig = z.object({ mcpServers: JsonObject.optional() }).loose()

/** Adds or replaces one entry under `mcpServers`. Other entries stay untouched. */
export function setMcpServer(file: string, name: string, entry: JsonObject): void {
  const config = readObject(file, McpConfig) ?? {}
  writeObject(file, { ...config, mcpServers: { ...config.mcpServers, [name]: entry } })
}

/** Removes one entry from `mcpServers`. Returns whether it was there. */
export function removeMcpServer(file: string, name: string): boolean {
  const config = readObject(file, McpConfig)
  if (!config?.mcpServers?.[name]) return false
  const { [name]: _removed, ...rest } = config.mcpServers
  writeObject(file, { ...config, mcpServers: rest })
  return true
}

/** Copies a file or folder of ours over `dst`. An older copy goes first, so files we dropped do not linger. */
export function replaceCopy(src: string, dst: string): void {
  fs.rmSync(dst, { recursive: true, force: true })
  fs.mkdirSync(path.dirname(dst), { recursive: true })
  fs.cpSync(src, dst, { recursive: true })
}

/** Removes a file or folder install wrote. Returns the report line, or none when it was not there. */
export function removeCopy(dst: string): string[] {
  if (!fs.existsSync(dst)) return []
  fs.rmSync(dst, { recursive: true })
  return [`removed ${dst}`]
}

/** The heading every skill of ours starts with. It tells our copy from a skill of the user's under the same name. */
const OUR_SKILL_RE = /^# agent-bridge\s*$/m

const isOurSkill = (dir: string): boolean => {
  try {
    return OUR_SKILL_RE.test(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'))
  } catch {
    return false
  }
}

/** Installs our skill folder, unless `dst` holds something else: that stays, and the line says so. */
export function installSkill(src: string, dst: string, label: string): string {
  if (fs.existsSync(dst) && !isOurSkill(dst)) return `${label} skipped: ${dst} is not from agent-bridge. Move it, then rerun.`
  replaceCopy(src, dst)
  return `${label} ${dst}`
}

/** Removes our skill folder. A skill of the user's under the same name stays. */
export const removeSkill = (dst: string): string[] => (isOurSkill(dst) ? removeCopy(dst) : [])

/**
 * Replaces another tool's text config atomically (temp file, then rename). Keeps the file's permissions, and
 * writes through a symlink, so a config kept in a dotfiles repo stays linked.
 */
export function writeText(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const exists = fs.existsSync(file)
  const target = exists ? fs.realpathSync(file) : file
  const tmp = `${target}.agent-bridge.tmp`
  fs.rmSync(tmp, { force: true })
  fs.writeFileSync(tmp, text, exists ? { mode: fs.statSync(target).mode & 0o777 } : {})
  fs.renameSync(tmp, target)
}
