import { describe, expect, it } from 'vitest'
import { stripCodexMcpToml, upsertCodexMcpToml } from './config-toml.js'

describe('Codex config.toml helpers', () => {
  it('creates a clean section when config.toml is empty', () => {
    const out = upsertCodexMcpToml('', '/opt/homebrew/bin/agent-bridge')
    expect(out).toBe('[mcp_servers.agent-bridge]\ncommand = "/opt/homebrew/bin/agent-bridge"\nargs = ["mcp", "codex"]\nenv_vars = ["CODEX_HOME"]\n')
  })

  it('preserves existing tables and updates idempotently', () => {
    const before = [
      'model = "gpt-6-luna"',
      '',
      '[mcp_servers.other]',
      'command = "/usr/local/bin/other"',
      '',
    ].join('\n')
    const first = upsertCodexMcpToml(before, '/bin/agent-bridge')
    expect(first).toContain('model = "gpt-6-luna"')
    expect(first).toContain('[mcp_servers.other]')
    expect(first).toContain('[mcp_servers.agent-bridge]')

    const second = upsertCodexMcpToml(first, '/opt/homebrew/bin/agent-bridge')
    expect(second.match(/\[mcp_servers\.agent-bridge\]/g)).toHaveLength(1)
    expect(second).toContain('command = "/opt/homebrew/bin/agent-bridge"')
    expect(second).toContain('[mcp_servers.other]')
  })

  it('strips only our section on uninstall, including quoted headers', () => {
    const content = [
      '[mcp_servers.first]',
      'command = "a"',
      '',
      '[mcp_servers."agent-bridge"]',
      'command = "/bin/agent-bridge"',
      'args = ["mcp", "codex"]',
      '',
      '[mcp_servers.second]',
      'command = "b"',
      '',
    ].join('\n')
    const { text, found } = stripCodexMcpToml(content)
    expect(found).toBe(true)
    expect(text).toContain('[mcp_servers.first]')
    expect(text).toContain('[mcp_servers.second]')
    expect(text).not.toContain('agent-bridge')
  })

  it('keeps what the user added to our entry, its tables and the comments around it', () => {
    const before = [
      '# mine',
      '[mcp_servers.agent-bridge] # bridge',
      'command = "/old/agent-bridge"',
      'startup_timeout_sec = 30',
      'args = [',
      '  "mcp", # ]',
      '  "codex",',
      ']',
      'env_vars = ["CODEX_HOME", "MINE"]',
      '',
      '[mcp_servers.agent-bridge.tools.send]',
      'approval_mode = "approve"',
      '',
      '# about other',
      '[mcp_servers.other]',
      'command = "x"',
      '',
    ].join('\n')
    const once = upsertCodexMcpToml(before, '/new/agent-bridge')
    expect(once).toBe(
      [
        '# mine',
        '[mcp_servers.agent-bridge] # bridge',
        'command = "/new/agent-bridge"',
        'args = ["mcp", "codex"]',
        'startup_timeout_sec = 30',
        'env_vars = ["CODEX_HOME", "MINE"]',
        '',
        '[mcp_servers.agent-bridge.tools.send]',
        'approval_mode = "approve"',
        '',
        '# about other',
        '[mcp_servers.other]',
        'command = "x"',
        '',
      ].join('\n'),
    )
    expect(upsertCodexMcpToml(once, '/new/agent-bridge')).toBe(once)
  })

  it('strips every table under ours, which Codex refuses to load alone, and keeps the next comment', () => {
    const { text } = stripCodexMcpToml(
      [
        'model = "m"',
        '',
        '[mcp_servers.agent-bridge]',
        'command = "x"',
        '',
        '[mcp_servers."agent-bridge".env]',
        'A = "1"',
        '',
        '[[mcp_servers.agent-bridge.list]]',
        'b = 1',
        '',
        '# about other',
        '[mcp_servers.agent-bridge-two]',
        'command = "y"',
        '',
      ].join('\n'),
    )
    expect(text).toBe('model = "m"\n\n# about other\n[mcp_servers.agent-bridge-two]\ncommand = "y"\n')
  })

  it('does not take text inside a multi-line string for our table', () => {
    const before = 'notes = """\n[mcp_servers.agent-bridge]\ncommand = "x"\n"""\n'
    expect(stripCodexMcpToml(before)).toEqual({ text: before, found: false })
    expect(upsertCodexMcpToml(before, '/bin/ab').startsWith(before)).toBe(true)
  })

  it('returns found=false when our section is absent', () => {
    const before = 'model = "gpt-6-luna"\n'
    expect(stripCodexMcpToml(before)).toEqual({ text: before, found: false })
  })
})
