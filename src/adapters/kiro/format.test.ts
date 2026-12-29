import { describe, expect, it } from 'vitest'
import type { Message } from '../../schema.js'
import { formatDrained, joinedText } from './format.js'

const msg: Message = { id: 'm1', from: 'b-claude', to: 'b-kiro', text: 'hello kiro', ts: '2026-12-29T00:00:00.000Z', verified: true }

describe('kiro format', () => {
  it('spells out the no-idle-wake limitation on join', () => {
    const out = joinedText('app-kiro')
    expect(out).toContain('no idle-session wake')
    expect(out).toContain('UserPromptSubmit')
    expect(out).toContain('agent-bridge send --as app-kiro')
  })

  it('formats drained messages with a heredoc reply line for verified senders', () => {
    const out = formatDrained([msg])
    expect(out).toContain('hello kiro')
    expect(out).toContain('reply: agent-bridge send --as b-kiro b-claude - <<')
  })

  it('warns on unverified senders', () => {
    const out = formatDrained([{ ...msg, verified: false }])
    expect(out).toContain('"b-claude" is unverified')
  })
})
