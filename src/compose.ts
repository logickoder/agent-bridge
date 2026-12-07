import fs from 'node:fs'
import path from 'node:path'
import { request } from './client/index.js'
import { checkAttachmentDirs, formatAttachments, formatReport } from './format.js'
import { toError } from './lib/errors.js'

export interface MessageParts {
  text?: string | undefined
  /** `key=value` pairs for the report block. */
  report?: readonly string[] | undefined
  /** Absolute file paths, listed with their sizes, never inlined. */
  attach?: readonly string[] | undefined
  /** The receiver by name, for the folder check. Absent when sending by kind. */
  to?: string | undefined
}

export interface Composed {
  text: string
  /** Attachments outside the receiver's folder. Only warns, so callers await it after the send. */
  warnings: Promise<string[]>
}

/**
 * One message from its parts: the report, the text, then the attachment list. Shared by the CLI and the MCP
 * send tool, so both check attachments the same way. Throws when nothing is left to send.
 */
export function composeMessage(parts: MessageParts, empty: string): Composed {
  const attach = parts.attach ?? []
  const items = attach.map(p => {
    if (!path.isAbsolute(p)) throw new Error(`attach path must be absolute, got "${p}".`)
    let st: fs.Stats
    try {
      st = fs.statSync(p)
    } catch (err) {
      throw new Error(`cannot stat attachment "${p}": ${toError(err).message}`)
    }
    if (!st.isFile()) throw new Error(`attachment "${p}" is not a file.`)
    return { path: p, size: st.size }
  })
  const body = parts.text?.trim() ? parts.text : ''
  const text = [formatReport(parts.report ?? []), body, formatAttachments(items)].filter(Boolean).join('\n\n')
  if (!text.trim()) throw new Error(empty)
  const to = parts.to
  const warnings =
    items.length && to
      ? request({ op: 'status' }, 'status').then(
          st => checkAttachmentDirs(attach, st.peers.find(p => p.name === to)?.folder, path.relative),
          () => [],
        )
      : Promise.resolve([])
  return { text, warnings }
}
