import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cappedOutput, type HookOutput } from './hook.js'

const never = <T>(): Promise<T> => new Promise(() => {})

describe('cappedOutput', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  const run = async (work: () => Promise<HookOutput>, fallback?: string) => {
    const printed: string[] = []
    const logs: string[] = []
    const done = cappedOutput(work, async t => void printed.push(t), {
      budgetMs: 1500,
      log: m => void logs.push(m),
      ...(fallback !== undefined ? { fallback } : {}),
    })
    await vi.advanceTimersByTimeAsync(1500)
    await done
    return { printed, logs }
  }

  it('prints the text, then acks', async () => {
    const after = vi.fn(async () => {})
    expect((await run(async () => ({ text: 'hi', after }), '{}')).printed).toEqual(['hi'])
    expect(after).toHaveBeenCalledOnce()
  })

  it('prints the fallback, or nothing without one, when there is nothing to say', async () => {
    expect((await run(async () => ({}), '{}')).printed).toEqual(['{}'])
    expect((await run(async () => ({}))).printed).toEqual([])
  })

  it('prints the fallback once when time runs out, and never acks late output', async () => {
    const after = vi.fn(async () => {})
    const slow = () => new Promise<HookOutput>(resolve => setTimeout(() => resolve({ text: 'late', after }), 5000))
    expect((await run(slow, '{}')).printed).toEqual(['{}'])
    await vi.advanceTimersByTimeAsync(5000)
    expect(after).not.toHaveBeenCalled()
  })

  it('fails open and logs when the work throws', async () => {
    const r = await run(async () => Promise.reject(new Error('down')), '{}')
    expect(r).toEqual({ printed: ['{}'], logs: ['failed: down'] })
  })

  it('stops waiting for a hung ack', async () => {
    expect((await run(async () => ({ text: 'hi', after: () => never<void>() }))).printed).toEqual(['hi'])
  })
})
