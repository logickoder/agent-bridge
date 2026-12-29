import { SERVER_NAME } from '../../mcp/identity.js'

/**
 * Edits to our entry in Codex's `config.toml`. The user's file: everything we did not write stays, comments included.
 * Pure. No TOML library: a parse and re-print would drop the comments.
 */

const NAME = `(?:"${SERVER_NAME}"|'${SERVER_NAME}'|${SERVER_NAME})`
const TABLE = `^\\s*\\[\\[?\\s*(?:mcp_servers|"mcp_servers"|'mcp_servers')\\s*\\.\\s*${NAME}\\s*`
/** `[mcp_servers.agent-bridge]`. */
const OUR_TABLE_RE = new RegExp(`${TABLE}\\]`)
/** That, or any table under it, such as `[mcp_servers.agent-bridge.env]`. */
const OUR_TABLES_RE = new RegExp(`${TABLE}[.\\]]`)
const HEADER_RE = /^\s*\[/
const KEY_RE = /^\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_-]+))\s*[=.]/
const BLANK_OR_COMMENT_RE = /^\s*(?:#.*)?$/

interface Line {
  text: string
  /** Inside a value that began on an earlier line: never a header or a key, whatever it looks like. */
  inValue: boolean
}

/** Splits into lines, tracking multi-line strings and arrays. */
function scan(content: string): Line[] {
  let quote: '"""' | "'''" | undefined
  let depth = 0
  return content.split(/\r?\n/).map(text => {
    const line = { text, inValue: quote !== undefined || depth > 0 }
    // Brackets of a header are not an array.
    if (!line.inValue && HEADER_RE.test(text)) return line
    let i = 0
    while (i < text.length) {
      if (quote) {
        if (quote === '"""' && text[i] === '\\') i += 2
        else if (text.startsWith(quote, i)) {
          i += 3
          quote = undefined
        } else i++
        continue
      }
      const c = text[i]
      if (c === '#') break
      if (text.startsWith('"""', i) || text.startsWith("'''", i)) {
        quote = c === '"' ? '"""' : "'''"
        i += 3
        continue
      }
      if (c === '"' || c === "'") {
        i++
        while (i < text.length && text[i] !== c) i += c === '"' && text[i] === '\\' ? 2 : 1
      } else if (c === '[') depth++
      else if (c === ']') depth = Math.max(0, depth - 1)
      i++
    }
    return line
  })
}

const isHeader = (l: Line): boolean => !l.inValue && HEADER_RE.test(l.text)

/** Index after the table that starts at `start`. Comments right above the next header belong to that header. */
function tableEnd(lines: Line[], start: number): number {
  let end = start + 1
  while (end < lines.length && !isHeader(lines[end] ?? { text: '', inValue: false })) end++
  const next = end
  while (end > start + 1) {
    const last = lines[end - 1]
    if (!last || last.inValue || !BLANK_OR_COMMENT_RE.test(last.text)) break
    end--
  }
  return end < next ? end : next
}

const keyOf = (l: Line): string | undefined => {
  if (l.inValue) return undefined
  const m = KEY_RE.exec(l.text)
  return m?.[1] ?? m?.[2] ?? m?.[3]
}

/** Codex starts MCP servers with a bare environment, so it has to be told to pass its home on. */
const ENV_VARS = 'env_vars = ["CODEX_HOME"]'

/**
 * Adds our server, or points an existing entry at `exe`. Only `command` and `args` are replaced: approval modes,
 * timeouts and the like that the user added stay, and so do tables under ours.
 */
export function upsertCodexMcpToml(content: string, exe: string): string {
  // A JSON string is a valid TOML basic string.
  const ours = [`command = ${JSON.stringify(exe)}`, 'args = ["mcp", "codex"]']
  const lines = scan(content)
  const start = lines.findIndex(l => !l.inValue && OUR_TABLE_RE.test(l.text))
  if (start < 0) {
    const section = [`[mcp_servers.${SERVER_NAME}]`, ...ours, ENV_VARS, ''].join('\n')
    const before = content.replace(/\s+$/, '')
    return before ? `${before}\n\n${section}` : section
  }
  const end = tableEnd(lines, start)
  const body: string[] = []
  let dropping = false
  let hasEnvVars = false
  for (const l of lines.slice(start + 1, end)) {
    const key = keyOf(l)
    if (!l.inValue) dropping = key === 'command' || key === 'args'
    if (key === 'env_vars') hasEnvVars = true
    if (!dropping) body.push(l.text)
  }
  const text = (part: Line[]): string[] => part.map(l => l.text)
  return [...text(lines.slice(0, start + 1)), ...ours, ...(hasEnvVars ? [] : [ENV_VARS]), ...body, ...text(lines.slice(end))].join('\n')
}

/**
 * Removes our server and every table under it. Codex refuses to start when a table like
 * `[mcp_servers.agent-bridge.env]` is left without its server.
 */
export function stripCodexMcpToml(content: string): { text: string; found: boolean } {
  const lines = scan(content)
  const out: string[] = []
  let found = false
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line) break
    if (line.inValue || !OUR_TABLES_RE.test(line.text)) {
      out.push(line.text)
      i++
      continue
    }
    found = true
    i = tableEnd(lines, i)
    // One blank line between what is left on either side.
    while (out.length && !out.at(-1)?.trim()) out.pop()
    while (i < lines.length && !lines[i]?.text.trim()) i++
    if (out.length && i < lines.length) out.push('')
  }
  if (!found) return { text: content, found }
  const text = out.join('\n').replace(/\s+$/, '')
  return { text: text ? `${text}\n` : '', found }
}
