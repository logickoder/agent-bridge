import { describe, expect, it } from 'vitest'
import { deliveredText } from './format.js'

describe('deliveredText', () => {
  const base = { id: 'm1', to: 'oc', text: 'hi', ts: 't' }

  it('adds the caution only for another user\'s agent', () => {
    expect(deliveredText([{ ...base, from: 'claude', verified: true }])).not.toMatch(/Untrusted external peer/)
    const remote = deliveredText([{ ...base, from: 'planner@bob', verified: false, origin: { network: 'team', member: 'bob', keyVerified: false, allow: 'ask' } }])
    expect(remote).toContain('reply: bridge_send(to="planner@bob")')
    expect(remote).toMatch(/Untrusted external peer/)
  })

  it('omits reply for noWake and batches multiple messages', () => {
    const quiet = deliveredText([{ ...base, from: 'claude', verified: true, noWake: true }])
    expect(quiet).toContain('[queued, no reply needed]')
    expect(quiet).not.toContain('reply:')

    const batch = deliveredText([
      { ...base, id: 'm1', from: 'claude', verified: true, text: 'one' },
      { ...base, id: 'm2', from: 'agy', verified: true, text: 'two' },
    ])
    expect(batch).toContain('#m1')
    expect(batch).toContain('#m2')
    expect(batch).toContain('reply: bridge_send(to="agy")')
  })
})
