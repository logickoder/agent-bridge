import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { until } from './harness.js'

// Runs the shipped Copilot and Pi extension files against a stub host and a CLI that hangs on every drain. Its first
// stream crashes; the second delivers a message, then says it was stopped and exits. Later ones stay up.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-ext-'))
const adapters = path.join(import.meta.dirname, '..', 'src', 'adapters')
const cli = path.join(dir, 'agent-bridge')
const callLog = path.join(dir, 'calls.jsonl')

beforeAll(() => {
  fs.writeFileSync(
    cli,
    `#!${process.execPath}
const args = process.argv.slice(2)
const sid = process.env.COPILOT_AGENT_SESSION_ID ?? process.env.PI_SESSION_ID
require('node:fs').appendFileSync(${JSON.stringify(callLog)}, JSON.stringify([sid, ...args]) + '\\n')
if (args[0] === 'join') setTimeout(() => console.log('Joined agent-bridge as "me".'), sid.endsWith('slow') ? 500 : 0)
if (args[0].endsWith('-stream')) {
  const runs = require('node:fs').readFileSync(${JSON.stringify(callLog)}, 'utf8').split('\\n').filter(l => l.includes(sid) && l.includes('-stream')).length
  if (runs === 1) process.exit(1)
  console.log(JSON.stringify({ type: 'message', text: 'after the crash' }))
  if (runs > 2) process.stdin.on('end', () => process.exit(0)).resume()
  else setTimeout(() => {
    console.log(JSON.stringify({ type: 'notice', text: 'stopped' }))
    process.exit(0)
  }, 300)
}
if (args[0].endsWith('-drain')) {
  if (!sid.endsWith('slow')) setInterval(() => {}, 1000)
  else if (args[1] !== '--ack') console.log(JSON.stringify({ text: 'queued text', ids: ['q1'] }))
}
`,
    { mode: 0o755 },
  )
})
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

const calls = (sid: string): string[] =>
  fs
    .readFileSync(callLog, 'utf8')
    .trim()
    .split('\n')
    .map(l => JSON.parse(l) as string[])
    .filter(c => c[0] === sid)
    .map(c => c.slice(1).join(' '))

const runNode = (file: string): unknown =>
  JSON.parse(execFileSync(process.execPath, [file], { env: { ...process.env, AGENT_BRIDGE_BIN: cli }, encoding: 'utf8', timeout: 20_000 }))

/** The turn-start cap is 1.5 s. The old limit was 15 s. */
const MAX_WAIT_MS = 6_000

describe('copilot extension', () => {
  it('registers the tools extension.json advertises, restarts a crashed stream, and does not hold up a prompt on a hung drain', () => {
    const root = path.join(dir, 'copilot')
    fs.cpSync(path.join(adapters, 'copilot', 'extension'), root, { recursive: true })
    const sdk = path.join(root, 'node_modules', '@microsoft', 'copilot-sdk')
    fs.mkdirSync(sdk, { recursive: true })
    fs.writeFileSync(path.join(sdk, 'package.json'), JSON.stringify({ type: 'module', exports: { './extension': './extension.js' } }))
    fs.writeFileSync(
      path.join(sdk, 'extension.js'),
      'export const joinSession = async config => { globalThis.config = config; return { sessionId: "cop-1", send: async m => void (globalThis.sent ??= []).push(m.prompt) } }',
    )
    const main = path.join(root, 'main.mjs')
    fs.writeFileSync(
      main,
      `await import('./extension.mjs')
const { tools, hooks } = globalThis.config
const tool = name => tools.definitions.find(t => t.name === name).handler
const joined = await tool('bridge_join')({ name: 'me' })
for (let i = 0; i < 150 && (globalThis.sent ?? []).length < 2; i++) await new Promise(r => setTimeout(r, 50))
// Long enough for a wrong restart after the notice to show up.
await new Promise(r => setTimeout(r, 1500))
await tool('bridge_join')({ name: 'me' })
const sent = [...globalThis.sent]
const t0 = Date.now()
const turn = await hooks.handlers.onUserPromptSubmitted()
const waited = Date.now() - t0
await hooks.handlers.onSessionEnd()
console.log(JSON.stringify({ sent, joined, turn, waited, handlers: tools.definitions.map(t => typeof t.handler), tools: tools.definitions.map(({ handler, ...t }) => t) }))
process.exit(0)`,
    )
    const out = runNode(main) as { sent: string[]; joined: string; turn: object; waited: number; handlers: string[]; tools: unknown }
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension.json'), 'utf8')) as { tools: unknown[] }
    expect(out.tools).toEqual(manifest.tools)
    expect(out.handlers).toEqual(manifest.tools.map(() => 'function'))
    expect(out.joined).toContain('Joined agent-bridge')
    expect(out.sent.slice(0, 2)).toEqual(['after the crash', 'stopped'])
    // Crash, restart, and the rejoin. None after the notice.
    expect(calls('cop-1').filter(c => c === 'copilot-stream')).toHaveLength(3)
    expect(out.turn).toEqual({})
    expect(out.waited).toBeLessThan(MAX_WAIT_MS)
    expect(calls('cop-1')).toEqual(expect.arrayContaining(['join --kind copilot me', 'copilot-stream', 'copilot-drain', 'leave --session cop-1']))
  }, 20_000)
})

describe('pi extension', () => {
  it('restarts a crashed stream, does not hold up a prompt on a hung drain, and leaves as the session that joined', async () => {
    process.env['AGENT_BRIDGE_BIN'] = cli
    const { default: extension } = await import('../src/adapters/pi/extension/agent-bridge.js')
    delete process.env['AGENT_BRIDGE_BIN']
    type Api = Parameters<typeof extension>[0]
    const on = new Map<string, Parameters<Api['on']>[1]>()
    const sent: string[] = []
    let command: Parameters<Api['registerCommand']>[1]['handler'] | undefined
    extension({
      on: (event, handler) => void on.set(event, handler),
      registerCommand: (_name, opts) => {
        command = opts.handler
      },
      registerTool: () => {},
      sendUserMessage: text => void sent.push(text),
    })
    const ctx = (sid: string) => ({ cwd: dir, sessionManager: { getSessionId: () => sid } })
    await command?.('me', ctx('pi-1'))
    await until(() => sent.length === 2, 'the restarted stream delivered, then stopped')
    expect(sent).toEqual(['after the crash', 'stopped'])
    // Long enough for a wrong restart after the notice to show up.
    await new Promise(r => setTimeout(r, 1500))
    expect(calls('pi-1').filter(c => c === 'pi-stream')).toHaveLength(2)
    await command?.('me', ctx('pi-1'))
    const t0 = Date.now()
    await on.get('before_agent_start')?.({}, ctx('pi-1'))
    expect(Date.now() - t0).toBeLessThan(MAX_WAIT_MS)
    // Pi can already be on another session here. The one that joined is the one to release.
    await on.get('session_shutdown')?.({}, ctx('pi-2'))
    expect(calls('pi-1')).toEqual(expect.arrayContaining(['join --kind pi me', 'pi-stream', 'pi-drain', 'leave --session pi-1']))
    expect(calls('pi-2')).toEqual([])
  }, 20_000)

  it('hands queued text over as a message, and a session that ends during its join leaves without a stream', async () => {
    process.env['AGENT_BRIDGE_BIN'] = cli
    vi.resetModules()
    const { default: extension } = await import('../src/adapters/pi/extension/agent-bridge.js')
    delete process.env['AGENT_BRIDGE_BIN']
    type Api = Parameters<typeof extension>[0]
    const load = () => {
      const on = new Map<string, Parameters<Api['on']>[1]>()
      let command: Parameters<Api['registerCommand']>[1]['handler'] | undefined
      extension({
        on: (event, handler) => void on.set(event, handler),
        registerCommand: (_name, opts) => {
          command = opts.handler
        },
        registerTool: () => {},
        sendUserMessage: () => {},
      })
      return { on, join: (sid: string) => command?.('me', ctx(sid)) }
    }
    const ctx = (sid: string) => ({ cwd: dir, sessionManager: { getSessionId: () => sid } })

    const a = load()
    await a.join('pi-a-slow')
    const options = { sections: {} }
    const turn = await a.on.get('before_agent_start')?.({ systemPromptOptions: options }, ctx('pi-a-slow'))
    expect(turn).toEqual({ message: { customType: 'agent-bridge', content: 'queued text', display: true } })
    expect(options).toEqual({ sections: {} })
    await until(() => calls('pi-a-slow').includes('pi-drain --ack q1'), 'handed-over text acked')
    await a.on.get('session_shutdown')?.({}, ctx('pi-a-slow'))

    const b = load()
    const joining = b.join('pi-b-slow')
    await until(() => calls('pi-b-slow').length > 0, 'join started')
    await b.on.get('session_shutdown')?.({}, ctx('pi-b-slow'))
    await joining
    expect(calls('pi-b-slow')).toEqual(['join --kind pi me', 'leave --session pi-b-slow'])
  }, 20_000)
})
