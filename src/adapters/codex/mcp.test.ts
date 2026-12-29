import { describe, expect, it } from 'vitest'
import type { Message } from '../../schema.js'
import { threadsFromMeta, waiting } from './mcp.js'

const msg: Message = { id: 'm1', from: 'b-claude', to: 'b-codex', text: 'fyi', ts: '2026-12-29T00:00:00.000Z', verified: true, noWake: true }

describe('threadsFromMeta', () => {
  it('reads the calling thread, then its session when that differs', () => {
    expect(threadsFromMeta({ threadId: 't-1', sessionId: 't-1', callId: 'x' })).toEqual(['t-1'])
    expect(threadsFromMeta({ threadId: 'sub', sessionId: 't-1' })).toEqual(['sub', 't-1'])
    expect(threadsFromMeta(undefined)).toEqual([])
  })
})

describe('waiting', () => {
  it('shows queued messages and acks them only after the reply went out', async () => {
    let acked = 0
    const later: (() => void)[] = []
    const drain = async () => ({ msgs: [msg], rejoin: false, ack: async () => void acked++ })
    expect(await waiting(['t-1'], drain, fn => later.push(fn))).toContain('fyi')
    expect(acked).toBe(0)
    for (const fn of later) fn()
    expect(acked).toBe(1)
  })

  it('says when direct delivery was lost, and stays quiet when the daemon does not answer', async () => {
    expect(await waiting(['t-1'], async () => ({ msgs: [], rejoin: true, ack: async () => {} }))).toContain('Call `join` again')
    expect(await waiting(['t-1'], async () => Promise.reject(new Error('down')))).toBe('')
  })
})
