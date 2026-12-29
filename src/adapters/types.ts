import type { Liveness } from '../lib/process.js'
import type { Message, PeerKind } from '../schema.js'

/** Where install writes. Adapters read their own config dirs from `env`. */
export interface InstallContext {
  /** Directory on PATH that holds the `agent-bridge` link. */
  binDir: string
  /** The `agent-bridge` executable on PATH: `binDir/agent-bridge`. */
  exe: string
  repo: string
  env: NodeJS.ProcessEnv
}

export interface Command {
  /** One usage line, e.g. `listen [--as name]   agy: wait for one message, print it, exit`. */
  usage: string
  run: (args: string[]) => void | Promise<void>
}

/**
 * Everything agent-specific. Members load their modules on call, so importing the registry stays cheap. The hub, daemon, tools and CLI core never branch on kind.
 * See docs/adding-an-agent.md.
 */
export interface Adapter {
  kind: PeerKind
  /** How a user joins from this agent, shown after install. */
  joinHint: string
  /** Env var holding this agent's session id in its shell, for `join` and `whoami`. */
  sessionEnv: string
  /** What `join` prints after the name: how this agent receives and sends from now on. */
  joined: (name: string, pushed: boolean) => Promise<string>
  /** A push endpoint from the agent's environment, registered by `join`. Absent: the agent receives by listening. */
  pushEndpoint?: (env: NodeJS.ProcessEnv) => Promise<Record<string, string> | undefined>
  /**
   * Whether an endpoint still reaches its session. Used by the daemon to drop dead push endpoints on demand,
   * on a slow network-presence timer, and when restoring saved endpoints at start. Only `gone` drops one, so
   * answer `gone` on proof and `unknown` when the check itself failed.
   */
  alive?: (endpoint: Record<string, string>) => Promise<Liveness>
  /**
   * True only when the push endpoint holds no credential and is safe to save to disk (`endpoints.json`)
   * so it survives a daemon restart. Requires `alive`.
   */
  persistEndpoint?: boolean
  /**
   * True when nothing can wake this agent: it never listens, and reads its queue when the user starts a turn.
   * `send --to-kind` then matches a peer that joined, since it never shows online.
   */
  queueOnly?: boolean
  /**
   * True when nothing fetches this agent's queue at the start of a turn. A `--no-wake` message then waits until the
   * agent uses the bridge or gets a waking message. The sender is told.
   */
  noTurnStartFetch?: boolean
  /** Pushes one message or a batch through an endpoint from pushEndpoint. Runs in the daemon. */
  deliver?: (endpoint: Record<string, string>, msgs: Message[]) => Promise<void>
  /** `agent-bridge mcp <kind>`: the MCP server this agent's client launches. */
  serveMcp: () => Promise<void>
  /** Extra CLI commands this agent needs (launcher, listener, hooks). Names must be unique across adapters. */
  commands: Record<string, Command>
  /** Writes this agent's config. Idempotent. Returns one line per change. */
  install: (ctx: InstallContext) => Promise<string[]>
  /** Removes only what install wrote. */
  uninstall: (ctx: InstallContext) => Promise<string[]>
}
