import { describe, expect, it, vi } from 'vitest'
import type { Message } from '../../schema.js'
import { hookOutput } from './hook.js'

const msg: Message = { id: 'm1', from: 'b-claude', to: 'b-kiro', text: 'queued hi', ts: '2026-12-29T00:00:00.000Z', verified: true }

describe('kiro hookOutput', () => {
  it('drains using session_id from stdin JSON or KIRO_SESSION_ID env', async () => {
    const ack = vi.fn(async () => {})
    const res1 = await hookOutput(JSON.stringify({ session_id: 'sess_1' }), {}, async s => {
      expect(s).toBe('sess_1')
      return { msgs: [msg], ack }
    })
    expect(res1.text).toContain('queued hi')
    expect(res1.ack).toBe(ack)

    const res2 = await hookOutput('', { KIRO_SESSION_ID: 'sess_2' }, async s => {
      expect(s).toBe('sess_2')
      return { msgs: [msg], ack }
    })
    expect(res2.text).toContain('queued hi')
  })

  it('returns empty text when session is missing, queue is empty, or drain fails', async () => {
    expect(await hookOutput('', {}, async () => ({ msgs: [msg], ack: async () => {} }))).toEqual({ text: '' })
    expect(await hookOutput(JSON.stringify({ session_id: 's1' }), {}, async () => ({ msgs: [], ack: async () => {} }))).toEqual({ text: '' })
    expect(
      await hookOutput(JSON.stringify({ session_id: 's1' }), {}, async () => {
        throw new Error('daemon down')
      }),
    ).toEqual({ text: '' })
  })
})
