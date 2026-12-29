// Standalone agent-bridge extension for GitHub Copilot CLI (docs/agents/copilot.md).
// Copied to ~/.copilot/extensions/agent-bridge/ by `agent-bridge install`. Node built-ins + @microsoft/copilot-sdk/extension only.

import { execFile, spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { joinSession } from '@microsoft/copilot-sdk/extension'

const CLI = process.env['AGENT_BRIDGE_BIN'] ?? 'agent-bridge'
const SESSION_ENV = 'COPILOT_AGENT_SESSION_ID'
const CLI_TIMEOUT_MS = 15_000
/** Copilot waits for the turn-start fetch, so a hung daemon must not hold up the user's prompt. */
const DRAIN_TIMEOUT_MS = 1_500
const RESTART_MS = 1_000
const MAX_RESTART_MS = 30_000

// Copilot advertises the tools from extension.json before this file runs, and refuses a call when the two differ.
const { tools } = JSON.parse(readFileSync(new URL('./extension.json', import.meta.url), 'utf8'))

let joinedName = null
let stream = null
let restart = null
let restartDelay = RESTART_MS

// Handlers and hooks run after joinSession resolves, so they can use `session` (assigned at the end).
const envFor = () => ({ ...process.env, [SESSION_ENV]: session.sessionId })

const runCli = (args, { input = '', timeout = CLI_TIMEOUT_MS } = {}) =>
  new Promise((resolve, reject) => {
    const child = execFile(CLI, args, { env: envFor(), timeout }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr).trim() || err.message))
      else resolve(String(stdout).trim())
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(input)
  })

const stopStream = () => {
  clearTimeout(restart)
  const child = stream
  stream = null
  child?.kill()
}

const startStream = () => {
  if (stream) return
  clearTimeout(restart)
  const child = spawn(CLI, ['copilot-stream'], { env: envFor(), stdio: ['pipe', 'pipe', 'ignore'] })
  stream = child
  // The stream says so before it ends for good, and stopStream clears `stream`. Ending any other way (a crash, a
  // kill, a CLI missing during an upgrade) would silence the session, so start it again. `close` comes after the last line.
  const died = () => {
    if (stream !== child) return
    stream = null
    restart = setTimeout(startStream, restartDelay)
    restartDelay = Math.min(restartDelay * 2, MAX_RESTART_MS)
  }
  child.on('error', died)
  child.on('close', died)
  createInterface({ input: child.stdout }).on('line', line => {
    // A stream replaced or stopped can still have a line buffered. Its notice must not end the new one.
    if (stream !== child) return
    let parsed
    try {
      parsed = JSON.parse(line)
    } catch {
      return
    }
    if (!parsed || typeof parsed.type !== 'string' || typeof parsed.text !== 'string') return
    restartDelay = RESTART_MS
    if (parsed.type !== 'message') {
      stopStream()
      joinedName = null
    }
    void session.send({ prompt: parsed.text }).catch(() => {})
  })
}

const leave = () => {
  stopStream()
  joinedName = null
  return runCli(['leave', '--session', session.sessionId])
}

const handlers = {
  bridge_join: async args => {
    const cliArgs = ['join', '--kind', 'copilot']
    if (args?.take) cliArgs.push('--take')
    if (args?.name) cliArgs.push(String(args.name))
    const out = await runCli(cliArgs)
    const match = /Joined agent-bridge as "([^"]+)"/.exec(out)
    if (match) joinedName = match[1]
    startStream()
    return out
  },
  bridge_send: async args => {
    if (!joinedName) throw new Error('not on agent-bridge yet. Call bridge_join first.')
    const cliArgs = ['send', '--as', joinedName]
    if (args?.no_wake) cliArgs.push('--no-wake')
    if (args?.to_kind) cliArgs.push('--to-kind', String(args.to_kind))
    else if (args?.to) cliArgs.push(String(args.to))
    else throw new Error('pass one of "to" or "to_kind".')
    cliArgs.push('-')
    return runCli(cliArgs, { input: String(args?.text ?? '') })
  },
  bridge_peers: async args => runCli(args?.all ? ['peers', '--all'] : ['peers']),
  bridge_leave: leave,
}

const session = await joinSession({
  tools: { definitions: tools.map(tool => ({ ...tool, handler: handlers[tool.name] })) },
  hooks: {
    handlers: {
      onUserPromptSubmitted: async () => {
        if (!joinedName) return {}
        try {
          const out = await runCli(['copilot-drain'], { timeout: DRAIN_TIMEOUT_MS })
          if (!out) return {}
          const parsed = JSON.parse(out)
          if (!parsed || typeof parsed.text !== 'string' || !Array.isArray(parsed.ids)) return {}
          // Not awaited: a failed ack only shows the messages again.
          void runCli(['copilot-drain', '--ack', ...parsed.ids]).catch(() => {})
          return { additionalContext: parsed.text }
        } catch {
          return {}
        }
      },
      onSessionEnd: async () => {
        if (joinedName) await leave().catch(() => {})
        else stopStream()
      },
    },
  },
})

process.on('SIGTERM', () => {
  stopStream()
  process.exit(0)
})
