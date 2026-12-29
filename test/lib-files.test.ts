import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { installSkill, removeCopy, removeMcpServer, removeSkill, replaceCopy, setMcpServer, writeText } from '../src/lib/config.js'
import { probeConnect } from '../src/lib/process.js'

// Real files and sockets, so this lives in test/, not next to the units.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-lib-'))
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('mcp server entries', () => {
  it('adds and removes ours, leaving everything else as it was', () => {
    const file = path.join(dir, 'mcp.json')
    const before = { theme: 'dark', mcpServers: { other: { command: 'x' } } }
    fs.writeFileSync(file, JSON.stringify(before))
    setMcpServer(file, 'ours', { command: 'y' })
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ ...before, mcpServers: { ...before.mcpServers, ours: { command: 'y' } } })
    expect(removeMcpServer(file, 'ours')).toBe(true)
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(before)
    expect(removeMcpServer(file, 'ours')).toBe(false)
    expect(removeMcpServer(path.join(dir, 'none.json'), 'ours')).toBe(false)
  })
})

describe('mcp config file', () => {
  it('stays private and linked when an entry is added', () => {
    const real = path.join(dir, 'real-mcp.json')
    const link = path.join(dir, 'link-mcp.json')
    fs.writeFileSync(real, '{}', { mode: 0o600 })
    fs.symlinkSync(real, link)
    setMcpServer(link, 'ours', { command: 'y' })
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true)
    expect(fs.statSync(real).mode & 0o777).toBe(0o600)
    expect(JSON.parse(fs.readFileSync(real, 'utf8'))).toEqual({ mcpServers: { ours: { command: 'y' } } })
  })
})

describe('skills', () => {
  it.each(['agy', 'codex', 'kiro'])('replaces and removes our %s skill, and leaves a skill of the user alone', kind => {
    const src = path.join(import.meta.dirname, '..', 'src', 'adapters', kind, 'skill')
    const ours = path.join(dir, `${kind}-ours`)
    expect(installSkill(src, ours, 'x skill')).toBe(`x skill ${ours}`)
    fs.writeFileSync(path.join(ours, 'old'), '')
    installSkill(src, ours, 'x skill')
    expect(fs.existsSync(path.join(ours, 'old'))).toBe(false)
    expect(removeSkill(ours)).toEqual([`removed ${ours}`])

    const theirs = path.join(dir, `${kind}-theirs`)
    fs.mkdirSync(theirs)
    fs.writeFileSync(path.join(theirs, 'SKILL.md'), '---\nname: bridge\n---\n# My bridge\n')
    expect(installSkill(src, theirs, 'x skill')).toContain('skipped')
    expect(removeSkill(theirs)).toEqual([])
    expect(fs.readFileSync(path.join(theirs, 'SKILL.md'), 'utf8')).toContain('# My bridge')
  })
})

describe('copies', () => {
  it('replaces an older copy whole, and removes it once', () => {
    const src = path.join(dir, 'src')
    const dst = path.join(dir, 'deep', 'dst')
    fs.mkdirSync(src)
    fs.writeFileSync(path.join(src, 'new'), '')
    fs.mkdirSync(dst, { recursive: true })
    fs.writeFileSync(path.join(dst, 'old'), '')
    replaceCopy(src, dst)
    expect(fs.readdirSync(dst)).toEqual(['new'])
    expect(removeCopy(dst)).toEqual([`removed ${dst}`])
    expect(removeCopy(dst)).toEqual([])
  })
})

describe('writeText', () => {
  it('keeps permissions and symlinks, and leaves no temp file', () => {
    const home = path.join(dir, 'dotfiles')
    fs.mkdirSync(home)
    const real = path.join(home, 'config.toml')
    const link = path.join(dir, 'config.toml')
    fs.writeFileSync(real, 'old', { mode: 0o600 })
    fs.symlinkSync(real, link)
    writeText(link, 'new')
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true)
    expect(fs.readFileSync(real, 'utf8')).toBe('new')
    expect(fs.statSync(real).mode & 0o777).toBe(0o600)
    expect(fs.readdirSync(home)).toEqual(['config.toml'])
  })
})

describe('probeConnect', () => {
  it('is alive while something listens, and gone once nothing does', async () => {
    const sock = path.join(dir, 's.sock')
    const srv = net.createServer().listen(sock)
    await new Promise<void>(r => srv.once('listening', () => r()))
    expect(await probeConnect({ path: sock })).toBe('alive')
    await new Promise<void>(r => srv.close(() => r()))
    expect(await probeConnect({ path: sock })).toBe('gone')
  })
})
