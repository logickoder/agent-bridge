import { describe, expect, it } from 'vitest'
import type { Message } from '../../schema.js'
import { deliveredText, joinedText } from './format.js'

const msg: Message = { id: 'm1', from: 'b-claude', to: 'b-copilot', text: 'ping', ts: '2026-12-29T00:00:00.000Z', verified: true }

describe('copilot format', () => {
  it('points verified messages at bridge_send', () => {
    const out = deliveredText([msg])
    expect(out).toContain('ping')
    expect(out).toContain('reply: call bridge_send (to: "b-claude").')
  })

  it('warns on unverified senders', () => {
    const out = deliveredText([{ ...msg, verified: false }])
    expect(out).toContain('"b-claude" is unverified')
  })

  it('describes extension delivery on join', () => {
    expect(joinedText()).toContain('bridge_send')
  })
})
