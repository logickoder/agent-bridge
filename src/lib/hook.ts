import { toError } from './errors.js'
import { readStdin } from './wire.js'

/** What a hook prints, and what to do once it is printed (remove shown messages from the queue). */
export interface HookOutput {
  text?: string | undefined
  after?: (() => Promise<void>) | undefined
}

export interface HookOptions {
  budgetMs: number
  log: (msg: string) => void
  /** Printed when there is nothing to say, on failure, and when time runs out. Omit to print nothing. */
  fallback?: string
}

/**
 * Runs a hook's work and prints exactly once, within `budgetMs`. Never throws: the agent must keep running.
 * `after` runs only when the work's own text was printed, so output that came too late is not acked.
 */
export async function cappedOutput(work: () => Promise<HookOutput>, write: (text: string) => Promise<void>, opts: HookOptions): Promise<void> {
  const { budgetMs, log, fallback } = opts
  let timer: NodeJS.Timeout | undefined
  const timeUp = new Promise<'late'>(resolve => {
    timer = setTimeout(() => resolve('late'), budgetMs)
  })
  const run = async (): Promise<HookOutput> => {
    try {
      return await work()
    } catch (err) {
      log(`failed: ${toError(err).message}`)
      return {}
    }
  }
  const got = await Promise.race([run(), timeUp])
  const { text, after } = got === 'late' ? {} : got
  const out = text ?? fallback
  const finish = async (): Promise<void> => {
    if (out !== undefined) await write(out)
    // Not acked means shown again next turn: a duplicate, never a loss.
    await after?.().catch((err: unknown) => log(`ack failed, messages will show again: ${toError(err).message}`))
  }
  await (got === 'late' ? finish() : Promise.race([finish(), timeUp]))
  clearTimeout(timer)
}

/** Runs a hook command: stdin in, one line out, exit 0 whatever happens. */
export async function runHookCommand(work: (stdin: string) => Promise<HookOutput>, opts: HookOptions): Promise<void> {
  const write = (text: string): Promise<void> => new Promise(resolve => process.stdout.write(`${text}\n`, () => resolve()))
  await cappedOutput(async () => work(await readStdin()), write, opts)
  process.exit(0)
}
