/** The errno code of a Node error (`ENOENT`, `EEXIST`, ...), if it has one. */
export function errnoCode(err: unknown): string | undefined {
  return err instanceof Error && 'code' in err && typeof err.code === 'string' ? err.code : undefined
}

/** Anything thrown, as an Error. */
export function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err))
}

/** One error's code and message, without repeating a code the message already has. */
function codeAndMessage(err: Error): string {
  const code = errnoCode(err)
  if (!code || err.message.includes(code)) return err.message
  return err.message ? `${code}: ${err.message}` : code
}

/**
 * An error with its real reason. `fetch` only says "fetch failed" and puts the reason in `cause`. When every
 * address of a host failed, that cause is an AggregateError with an empty message and one error per address.
 */
export function describeError(err: unknown): string {
  const { message, cause } = toError(err)
  if (!(cause instanceof Error)) return message
  const each = cause instanceof AggregateError ? cause.errors.map(e => codeAndMessage(toError(e))) : []
  const why = [...new Set([codeAndMessage(cause), ...each])].filter(Boolean).join('; ')
  return why ? `${message} (${why})` : message
}

/** Nobody is listening on the daemon socket: it is missing or refuses connections. */
export function isDaemonDown(err: unknown): boolean {
  const code = errnoCode(err)
  return code === 'ENOENT' || code === 'ECONNREFUSED'
}
