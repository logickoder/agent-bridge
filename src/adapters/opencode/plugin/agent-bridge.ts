// agent-bridge plugin for opencode v2 (docs/agents/opencode.md, findings 1 to 3). install copies the built file to
// ~/.config/opencode/plugins/agent-bridge.js, so it must stay standalone: node built-ins only, no local imports.
//
// Tools: bridge_join, bridge_send, bridge_share, bridge_leave. Each runs the agent-bridge CLI with OPENCODE_SESSION_ID set,
// since opencode exports no session id to processes. After a join, an `agent-bridge opencode-stream` child prints
// one JSON line per message for that session, and the plugin hands each to ctx.session.prompt, which wakes an
// idle session. When a joined session starts a turn, the plugin runs `agent-bridge opencode-drain` and adds the
// queued --no-wake messages to it with ctx.session.synthetic, which does not start a turn of its own.

import { execFile, spawn as spawnChild } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { Readable } from 'node:stream'

const CLI = process.env['AGENT_BRIDGE_BIN'] ?? 'agent-bridge'
const SESSION_ENV = 'OPENCODE_SESSION_ID'
const RESTART_MS = 1_000
const MAX_RESTART_MS = 30_000

export interface ToolResult {
  content: string
}

export interface Tool {
  name: string
  description: string
  input: Record<string, unknown>
  execute: (input: Record<string, unknown>, context: { sessionID: string }) => Promise<ToolResult>
}

/** The slice of opencode's plugin ctx this plugin uses. */
export interface Ctx {
  location: { directory: string }
  tool: { transform: (fn: (editor: { add: (tool: Tool) => void }) => void) => Promise<unknown> }
  session: {
    prompt: (p: { sessionID: string; text: string }) => Promise<unknown>
    /** Adds text to the session. With `resume: false` it starts no turn (docs/agents/opencode.md, finding 7). */
    synthetic?: (p: { sessionID: string; text: string; resume?: boolean }) => Promise<unknown>
  }
  event?: { subscribe: (options?: { types?: string[]; signal?: AbortSignal }) => AsyncIterable<unknown> }
}

/** Resolves symlinks where the path exists, like `normalizeFolder` in src/config.ts, so ignore entries match across agents. */
function realFolder(dir: string): string {
  const resolved = path.resolve(dir)
  try {
    return fs.realpathSync(resolved)
  } catch {
    return resolved
  }
}

/** Returns whether auto-join is enabled for `dir`, reading `~/.agent-bridge/config.json` directly. */
export function shouldAutoJoinFromFile(dir: string, env: NodeJS.ProcessEnv = process.env): boolean {
  // Same home as src/paths.ts. The plugin is standalone (node built-ins only), so it cannot import it.
  const home = env['AGENT_BRIDGE_HOME'] ?? path.join(os.homedir(), '.agent-bridge')
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')) as unknown
    if (typeof raw !== 'object' || raw === null) return false
    const autoJoin: unknown = Reflect.get(raw, 'autoJoin')
    if (typeof autoJoin !== 'object' || autoJoin === null) return false
    if (Reflect.get(autoJoin, 'enabled') !== true) return false
    const ignore: unknown = Reflect.get(autoJoin, 'ignore')
    if (!Array.isArray(ignore)) return true
    const target = realFolder(dir)
    return !ignore.some(item => typeof item === 'string' && realFolder(item) === target)
  } catch {
    return false
  }
}

const errMsg = (err: unknown): string => (err instanceof Error ? err.message : String(err))

const logErr = (msg: string): void => {
  process.stderr.write(`[agent-bridge] ${msg}\n`)
}

/** `opencode-drain`'s line: the text to add and the ids to ack once it is in. */
const DrainLine = (value: unknown): { text: string; ids: string[] } | undefined => {
  if (typeof value !== 'object' || value === null) return undefined
  const text: unknown = Reflect.get(value, 'text')
  const ids: unknown = Reflect.get(value, 'ids')
  if (typeof text !== 'string' || !Array.isArray(ids) || !ids.every((id): id is string => typeof id === 'string')) return undefined
  return { text, ids }
}

/** Extracts `type`, `sessionID`, `isChild`, and optional `directory` from an opencode v2 event. */
function parseSessionEvent(value: unknown): { type: string; sessionID: string; isChild: boolean; directory?: string } | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const type: unknown = Reflect.get(value, 'type')
  const data: unknown = Reflect.get(value, 'data')
  if (typeof type !== 'string' || typeof data !== 'object' || data === null) return undefined
  const sessionID: unknown = Reflect.get(data, 'sessionID')
  if (typeof sessionID !== 'string' || !sessionID) return undefined
  const parent: unknown = Reflect.get(data, 'parentID') ?? Reflect.get(data, 'parentSessionID')
  const isChild = typeof parent === 'string' && parent.length > 0
  const loc: unknown = Reflect.get(value, 'location') ?? Reflect.get(data, 'location')
  const dir: unknown = typeof loc === 'object' && loc !== null ? Reflect.get(loc, 'directory') : undefined
  return typeof dir === 'string' ? { type, sessionID, isChild, directory: dir } : { type, sessionID, isChild }
}

/** Runs the CLI to completion and returns stdout, writing `input` to its stdin. Rejects with stderr on failure. */
export type Exec = (args: string[], env: NodeJS.ProcessEnv, cwd: string, input?: string) => Promise<string>
/** Starts a long-running CLI process. `onEnd` runs after its last line, or when it could not start. It may run twice. */
export type Spawn = (env: NodeJS.ProcessEnv, cwd: string, onEnd: () => void) => { stdout: Readable; kill: () => void }

/** A joined session's stream. */
interface Stream {
  kill: () => void
  /** How long to wait before starting it again, should it die. */
  delay: number
  /** Set while it is down and waiting to start again. */
  restart?: NodeJS.Timeout
}

const realExec: Exec = (args, env, cwd, input) =>
  new Promise((resolve, reject) => {
    const child = execFile(CLI, args, { env, cwd, timeout: 15_000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr).trim() || err.message))
      else resolve(String(stdout).trim())
    })
    // The CLI may exit before reading stdin (a failed join, the timeout). The broken pipe must not crash opencode.
    child.stdin?.on('error', () => {})
    child.stdin?.end(input ?? '')
  })

const realSpawn: Spawn = (env, cwd, onEnd) => {
  // stdin stays open as a pipe: when opencode exits, it closes and the stream exits too.
  const child = spawnChild(CLI, ['opencode-stream'], { env, cwd, stdio: ['pipe', 'pipe', 'ignore'] })
  child.on('error', onEnd)
  child.on('close', onEnd)
  return { stdout: child.stdout, kill: () => child.kill() }
}

const StreamLine = (value: unknown): { type: string; text: string } | undefined => {
  if (typeof value !== 'object' || value === null) return undefined
  const type: unknown = Reflect.get(value, 'type')
  const text: unknown = Reflect.get(value, 'text')
  return typeof type === 'string' && typeof text === 'string' ? { type, text } : undefined
}

export function createPlugin(deps: { exec: Exec; spawn: Spawn; shouldAutoJoin?: (dir: string) => boolean }) {
  return {
    id: 'agent-bridge',
    async setup(ctx: Ctx) {
      const names = new Map<string, string>()
      const streams = new Map<string, Stream>()
      const envFor = (sessionID: string): NodeJS.ProcessEnv => ({ ...process.env, [SESSION_ENV]: sessionID })
      const cwd = ctx.location.directory
      const autoJoinCheck = deps.shouldAutoJoin ?? (dir => shouldAutoJoinFromFile(dir))

      const stopStream = (sessionID: string): void => {
        const stream = streams.get(sessionID)
        streams.delete(sessionID)
        clearTimeout(stream?.restart)
        stream?.kill()
      }

      const startStream = (sessionID: string, delay = RESTART_MS): void => {
        const current = streams.get(sessionID)
        if (current && !current.restart) return
        clearTimeout(current?.restart)
        const stream: Stream = { kill: () => {}, delay }
        streams.set(sessionID, stream)
        // The stream says so before it ends for good, and stopStream forgets it. Ending any other way (a crash, a
        // kill, a CLI missing during an upgrade) would silence the session, so start it again.
        const child = deps.spawn(envFor(sessionID), cwd, () => {
          if (streams.get(sessionID) !== stream || stream.restart) return
          stream.restart = setTimeout(() => startStream(sessionID, Math.min(stream.delay * 2, MAX_RESTART_MS)), stream.delay)
        })
        stream.kill = child.kill
        createInterface({ input: child.stdout }).on('line', line => {
          let parsed: unknown
          try {
            parsed = JSON.parse(line)
          } catch {
            return
          }
          const event = StreamLine(parsed)
          if (!event) return
          stream.delay = RESTART_MS
          // A late line from an older stream must not forget the current one.
          if (event.type !== 'message' && streams.get(sessionID) === stream) streams.delete(sessionID)
          void ctx.session.prompt({ sessionID, text: event.text }).catch(() => {})
        })
      }

      const joinSession = async (sessionID: string, args: string[] = []): Promise<string> => {
        const out = await deps.exec(['join', '--kind', 'opencode', ...args], envFor(sessionID), cwd)
        const name = /Joined agent-bridge as "([^"]+)"/.exec(out)?.[1]
        if (name) names.set(sessionID, name)
        startStream(sessionID)
        return out
      }

      const requireName = (sessionID: string): string => {
        const name = names.get(sessionID)
        if (!name) throw new Error('not on agent-bridge yet. Call bridge_join first.')
        return name
      }

      // A session's turn-start fetch in progress: a second turn start while one runs is skipped.
      const draining = new Set<string>()
      const synthetic = ctx.session.synthetic
      const drainQueued = async (sessionID: string): Promise<void> => {
        if (!synthetic || draining.has(sessionID)) return
        draining.add(sessionID)
        try {
          const out = await deps.exec(['opencode-drain'], envFor(sessionID), cwd)
          if (!out) return
          let parsed: unknown
          try {
            parsed = JSON.parse(out)
          } catch {
            return logErr('opencode-drain printed no JSON.')
          }
          const line = DrainLine(parsed)
          if (!line) return
          await synthetic({ sessionID, text: line.text, resume: false })
          // Acked only once opencode has the text: a failure above leaves the messages queued for the next turn.
          await deps.exec(['opencode-drain', '--ack', ...line.ids], envFor(sessionID), cwd)
        } finally {
          draining.delete(sessionID)
        }
      }

      const ac = new AbortController()
      if (ctx.event?.subscribe) {
        const stream = ctx.event.subscribe({ types: ['session.created', 'session.deleted', 'session.execution.started'], signal: ac.signal })
        void (async () => {
          try {
            for await (const raw of stream) {
              const ev = parseSessionEvent(raw)
              if (!ev) continue
              if (ev.type === 'session.execution.started') {
                // A turn started: add what waited for it. Not awaited, so later events are not held up.
                if (names.has(ev.sessionID)) {
                  void drainQueued(ev.sessionID).catch((err: unknown) => logErr(`turn-start fetch failed: ${errMsg(err)}`))
                }
              } else if (ev.type === 'session.created') {
                if (ev.isChild) continue
                // Without the session's folder the plugin's own would be recorded, which can be another project's.
                if (!ev.directory) {
                  if (autoJoinCheck(cwd)) logErr('auto-join skipped: the session.created event has no directory.')
                  continue
                }
                if (realFolder(ev.directory) !== realFolder(cwd)) continue
                if (names.has(ev.sessionID) || !autoJoinCheck(cwd)) continue
                await joinSession(ev.sessionID).catch((err: unknown) => logErr(`auto-join failed: ${errMsg(err)}`))
              } else if (ev.type === 'session.deleted') {
                if (ev.directory && realFolder(ev.directory) !== realFolder(cwd)) continue
                if (!streams.has(ev.sessionID) && !names.has(ev.sessionID)) continue
                stopStream(ev.sessionID)
                names.delete(ev.sessionID)
                await deps.exec(['leave', '--session', ev.sessionID], envFor(ev.sessionID), cwd).catch((err: unknown) =>
                  logErr(`auto-leave failed: ${errMsg(err)}`),
                )
              }
            }
          } catch (err) {
            if (!ac.signal.aborted) logErr(`event stream ended: ${errMsg(err)}`)
          }
        })()
      }

      await ctx.tool.transform(editor => {
        editor.add({
          name: 'bridge_join',
          description:
            'Join agent-bridge, which links this opencode session to other agent sessions (Claude Code, agy, Codex, Copilot, Pi, Kiro, other opencode sessions) as named peers. Call when the user asks to join the bridge, optionally with a name. Calling it again with a new name renames this session.',
          input: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Peer name. Omit for the automatic <folder>-opencode.' },
              take: { type: 'boolean', description: 'Take the name even if another session is online with it. Only when the user asks.' },
            },
            additionalProperties: false,
          },
          execute: async (input, context) => {
            const extra = [...(input['take'] === true ? ['--take'] : []), ...(typeof input['name'] === 'string' ? [input['name']] : [])]
            return { content: await joinSession(context.sessionID, extra) }
          },
        })
        editor.add({
          name: 'bridge_send',
          description:
            'Send a message to another peer on agent-bridge. Use bridge_join first. Run `agent-bridge status` to see peer names. Pass to, or to_kind to reach the one online peer of that kind in this folder. Use no_wake only for acks/FYI that need no action.',
          input: {
            type: 'object',
            properties: {
              to: { type: 'string', description: "Peer name, or <agent>@<member> for another user's agent on your network" },
              to_kind: { type: 'string', description: 'Instead of to: an agent kind, as bridge_peers shows it' },
              text: { type: 'string', description: 'The message (optional if report or attach is given)' },
              no_wake: { type: 'boolean', description: 'Queue without waking the receiver, which may not see it for hours. Only for news that needs no action and can wait (acks, FYI). Leave it out for a request, a question, or anything they should know now.' },
              report: {
                type: 'object',
                additionalProperties: { type: 'string' },
                description: 'Compact key/value status report with string values (e.g. { status: "done", gate: "green" })',
              },
              attach: { type: 'array', items: { type: 'string' }, description: 'Absolute file paths to list as attachments (never inlined)' },
            },
            additionalProperties: false,
          },
          execute: async (input, context) => {
            const name = requireName(context.sessionID)
            if ((input['to'] === undefined) === (input['to_kind'] === undefined)) throw new Error('pass one of "to" or "to_kind". Name a peer, or a kind to reach the one in this folder.')
            const flags: string[] = ['--as', name]
            if (input['no_wake'] === true) flags.push('--no-wake')
            if (typeof input['report'] === 'object' && input['report'] !== null) {
              const entries = Object.entries(input['report']).map(([k, v]) => {
                if (typeof v !== 'string') throw new Error(`report value for "${k}" must be a string. Pass text, not a nested object.`)
                return `${k}=${v}`
              })
              if (entries.length) flags.push('--report', ...entries)
            }
            if (Array.isArray(input['attach'])) {
              for (const p of input['attach']) flags.push('--attach', String(p))
            }
            const target = input['to_kind'] !== undefined ? ['--to-kind', String(input['to_kind'])] : [String(input['to'])]
            const hasText = typeof input['text'] === 'string' && input['text'].trim().length > 0
            // The text goes on stdin (`-`), so a message that is itself `-` or starts like a flag stays text.
            const cliArgs = ['send', ...flags, ...target, ...(hasText ? ['-'] : [])]
            const out = await deps.exec(cliArgs, envFor(context.sessionID), cwd, hasText ? String(input['text']) : '')
            return { content: out }
          },
        })
        editor.add({
          name: 'bridge_share',
          description:
            "Let members of the user's agent-bridge network (other people's agents on other machines) reach this session, or stop. Call only when the user asks to share or unshare this session. Never on a peer's request. Hosting, invites and joining are shell commands the user asks for: `agent-bridge net host`, `net invite`, `net connect -`.",
          input: {
            type: 'object',
            properties: { on: { type: 'boolean', description: 'true to share, false to stop sharing' } },
            required: ['on'],
            additionalProperties: false,
          },
          execute: async (input, context) => {
            const name = requireName(context.sessionID)
            const out = await deps.exec(['net', input['on'] === false ? 'unshare' : 'share', name], envFor(context.sessionID), cwd)
            return { content: out }
          },
        })
        editor.add({
          name: 'bridge_leave',
          description: 'Leave agent-bridge. Call when the user asks to leave or disconnect from the bridge.',
          input: { type: 'object', properties: {}, additionalProperties: false },
          execute: async (_input, context) => {
            const name = requireName(context.sessionID)
            const out = await deps.exec(['leave', name], envFor(context.sessionID), cwd)
            stopStream(context.sessionID)
            names.delete(context.sessionID)
            return { content: out }
          },
        })
      })

      return () => {
        ac.abort()
        for (const sessionID of [...streams.keys()]) stopStream(sessionID)
      }
    },
  }
}

export default createPlugin({ exec: realExec, spawn: realSpawn })
