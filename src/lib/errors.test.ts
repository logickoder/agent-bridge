import { describe, expect, it } from 'vitest'
import { describeError, errnoCode, isDaemonDown, toError } from './errors.js'

const withCode = (code: string): Error => Object.assign(new Error(code), { code })

describe('errnoCode', () => {
  it('reads a string code and ignores anything else', () => {
    expect(errnoCode(withCode('ENOENT'))).toBe('ENOENT')
    expect(errnoCode(new Error('plain'))).toBeUndefined()
    expect(errnoCode('ENOENT')).toBeUndefined()
  })
})

describe('isDaemonDown', () => {
  it('is true only for a missing or refusing socket', () => {
    expect(isDaemonDown(withCode('ENOENT'))).toBe(true)
    expect(isDaemonDown(withCode('ECONNREFUSED'))).toBe(true)
    expect(isDaemonDown(withCode('EACCES'))).toBe(false)
  })
})

describe('toError', () => {
  it('keeps errors and wraps everything else', () => {
    const err = new Error('x')
    expect(toError(err)).toBe(err)
    expect(toError('boom').message).toBe('boom')
  })
})

describe('describeError', () => {
  const failed = (cause?: unknown): TypeError => new TypeError('fetch failed', { cause })
  const coded = (message: string, code: string): Error => Object.assign(new Error(message), { code })

  it('lists what happened at each address when the cause has no message', () => {
    const cause = Object.assign(
      new AggregateError([coded('connect ETIMEDOUT 192.0.2.1:443', 'ETIMEDOUT'), coded('connect ENETUNREACH 2001:db8::1:443', 'ENETUNREACH')], ''),
      { code: 'ETIMEDOUT' },
    )
    expect(describeError(failed(cause))).toBe('fetch failed (ETIMEDOUT; connect ETIMEDOUT 192.0.2.1:443; connect ENETUNREACH 2001:db8::1:443)')
  })

  it('adds a code the message lacks, and does not repeat one it has', () => {
    expect(describeError(failed(coded('Connect Timeout Error', 'UND_ERR_CONNECT_TIMEOUT')))).toBe('fetch failed (UND_ERR_CONNECT_TIMEOUT: Connect Timeout Error)')
    expect(describeError(failed(coded('getaddrinfo ENOTFOUND x.test', 'ENOTFOUND')))).toBe('fetch failed (getaddrinfo ENOTFOUND x.test)')
  })

  it('leaves out the parentheses when there is nothing to show', () => {
    expect(describeError(failed(new AggregateError([], '')))).toBe('fetch failed')
    expect(describeError(failed())).toBe('fetch failed')
    expect(describeError('plain')).toBe('plain')
  })
})
