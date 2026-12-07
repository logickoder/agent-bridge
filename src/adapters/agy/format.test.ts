import { describe, expect, it } from 'vitest'
import type { Message } from '../../schema.js'
import { formatDrained, formatListened, formatPushed } from './format.js'

const msg = (over: Partial<Message> = {}): Message => ({ id: 'm1', from: 'claude', to: 'agy', text: 'hello', ts: '2026-11-02T00:00:00.000Z', ...over })

describe('formatListened', () => {
  it('shows the message, how to reply, and how to re-arm with the right name', () => {
    const out = formatListened([msg({ to: 'reviewer', verified: true })])
    expect(out).toContain('hello')
    expect(out).toContain('reply: agent-bridge send --as reviewer claude -')
    expect(out).toContain('`agent-bridge listen --as reviewer`')
  })
})

describe('formatDrained', () => {
  it('lists every message in order in one block', () => {
    const out = formatDrained([msg(), msg({ id: 'm2', text: 'again' }), msg({ id: 'm3', to: 'agy-b', text: 'b' })])
    expect(out).toContain('hello')
    expect(out).toContain('again')
    expect(out).toContain('#m1')
    expect(out).toContain('#m2')
    expect(out).toContain('#m3')
  })

  it('marks noWake messages as [queued, no reply needed] and omits reply recipe', () => {
    const out = formatDrained([msg({ verified: true, noWake: true, text: 'ack' })])
    expect(out).toContain('[queued, no reply needed]')
    expect(out).not.toContain('reply:')
  })
})

describe('reply hints for unverified senders', () => {
  it('does not suggest replying to an unverified sender', () => {
    const shellMsg = msg({ from: 'shell', verified: false })
    expect(formatDrained([shellMsg])).not.toContain('agent-bridge send --as agy shell')
    expect(formatDrained([shellMsg])).toMatch(/unverified/)
    expect(formatPushed([msg({ from: 'b-claude', verified: true })])).toContain('reply: agent-bridge send --as agy b-claude -')
  })
})

describe('messages from another user\'s agent', () => {
  it('gives a reply command and the caution, not the unchecked-peer hint', () => {
    const out = formatListened([msg({ from: 'planner@bob', verified: false, origin: { network: 'team', member: 'bob', keyVerified: false, allow: 'ask' } })])
    expect(out).toContain('reply: agent-bridge send --as agy planner@bob -')
    expect(out).toMatch(/Untrusted external peer/)
    expect(out).not.toMatch(/answer the user unless/)
  })
})

describe('wrapper size', () => {
  it('keeps pushed wrapper compact (< 50 tokens / < 200 chars overhead)', () => {
    const body = 'hi'
    const out = formatPushed([msg({ verified: true, text: body })])
    const overhead = out.length - body.length
    expect(overhead).toBeLessThan(200)
  })
})
