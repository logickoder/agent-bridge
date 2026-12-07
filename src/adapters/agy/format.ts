import { batchText, isRemote, renderBatch, replyLine, sendGuide } from '../../format.js'
import type { Message } from '../../schema.js'

/** agy's run_command option: return to the agent this soon, leaving the command in the background. */
const WAIT_MS = 500

export const listenCommand = (as: string): string => `agent-bridge listen --as ${as}`

export const sendHint = (as: string): string => `Send with run_command: ${sendGuide(as)}.`

export const rearmHint = (as: string): string =>
  `Re-arm: run \`${listenCommand(as)}\` in background (WaitMsBeforeAsync ${WAIT_MS}) before ending your turn.`

const agyReply = (m: Message): string =>
  m.verified === true || isRemote(m) ? replyLine(m) : `"${m.from}" is unverified; answer the user unless \`agent-bridge peers\` lists it online.`

const renderBlock = (msgs: Message[]): { body: string; footer: string[] } => renderBatch(msgs, agyReply)

/** What a woken agy listener prints. */
export function formatListened(msgs: Message[]): string {
  const { body, footer } = renderBlock(msgs)
  const to = msgs[msgs.length - 1]?.to ?? ''
  return `${body}\n${[...footer, ...(to ? [rearmHint(to)] : [])].join('\n')}`
}

/** What the PreInvocation hook injects. */
export function formatDrained(msgs: Message[]): string {
  return batchText(msgs, agyReply)
}

export const supersededNotice = (by: string): string =>
  `[agent-bridge] Another session (${by}) took over this peer name. Do not re-arm the listener. Tell the user if they expected this session to stay linked.`

export const stoppedNotice = '[agent-bridge] This peer left the bridge. Do not re-arm the listener.'

/** What `join` prints for agy after the name. */
export const joinedText = (name: string, pushed: boolean): string =>
  [
    pushed
      ? 'Messages arrive in this conversation directly. No listener needed.'
      : `Direct delivery is unavailable here. Listen: run \`${listenCommand(name)}\` with run_command in the background.`,
    sendHint(name),
  ].join('\n')

/** What agentapi delivers. agy's transcript does not show it, so agy is asked to name the sender in its reply. */
export function formatPushed(msgs: Message[]): string {
  const { body, footer } = renderBlock(msgs)
  const senders = [...new Set(msgs.map(m => m.from))].join(', ')
  return `${body}\n${[`Prefix: "From ${senders}: <summary>"`, ...footer].join('\n')}`
}
