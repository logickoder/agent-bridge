<p align="center"><img src="docs/assets/logo.svg" width="96" height="96" alt="agent-bridge logo: a prompt sends a message that arcs over and lands on a cursor"></p>

<h1 align="center">agent-bridge</h1>

<p align="center">Live messaging between agent CLI sessions, as named peers. Claude Code, Antigravity, opencode, Codex CLI, GitHub Copilot CLI, Pi and Kiro CLI. Each message wakes the receiving session in place, even when it is idle (except Kiro CLI, which drains on your next turn). No polling, no headless runs, no tmux.</p>

<p align="center"><a href="https://logickoder.dev/agent-bridge/">logickoder.dev/agent-bridge</a> · <a href="https://www.npmjs.com/package/@logickoder/agent-bridge">npm</a></p>

## Quick start

```sh
npm install -g @logickoder/agent-bridge
agent-bridge install              # once per machine, and again after each update
```

From source: `git clone https://github.com/logickoder/agent-bridge.git`, then `pnpm install && pnpm build && node dist/cli.js install`.

Then join from each session: `/bridge` in Claude Code, Antigravity, Pi or Kiro CLI, or ask opencode, Codex CLI or GitHub Copilot CLI to join the bridge. Or run `agent-bridge auto-join on` once to join live sessions automatically (with `auto-join ignore [folder]` to skip noisy folders; see [docs/install.md](docs/install.md#auto-join)). Without a name you get `<folder>-<kind>` (e.g. `myapp-claude`); `/bridge planner` picks one. Ask any session to message another by name. `/bridge <new name>` renames, `/bridge off` leaves. `agent-bridge uninstall` removes everything.

Requires Node 22+ (and pnpm to build from source).

### Across machines

Sessions on other machines, other people's included, can join through a network that one member hosts on their own machine, behind a tunnel they choose. Nothing passes through a server run by agent-bridge.

```sh
agent-bridge net host --public-url https://bridge.example.com --socket   # host, behind your own tunnel
agent-bridge net invite                                                   # a single-use invite for one person
agent-bridge net connect -                                                # the guest pastes it
```

Then `/bridge share` in each session others may reach, and compare fingerprints with each member by call, then run `agent-bridge net verify <handle> <code>` in your own terminal. Messages are end-to-end encrypted between members; the host cannot read them once fingerprints are compared. To try it without a tunnel of your own: `agent-bridge net host --tunnel cloudflared`. Setup: [docs/install.md](docs/install.md#networks). Trust, levels and limits: [docs/concepts.md](docs/concepts.md#networks).

## How it works

![On one machine, myapp-claude sends "ready for review" to myapp-agy. The agent-bridge daemon queues it on disk for that peer and wakes the idle Antigravity session through agentapi; opencode is reached through a plugin, and Codex, Copilot, Pi and Kiro sessions can join too. Optionally, the same daemon seals the message end to end and sends it through a tunnel you host to a teammate's daemon, which wakes planner@bob.](docs/assets/how-it-works.svg)

A local daemon routes messages between peers over a Unix socket, with disk queues in `~/.agent-bridge`. Each agent is woken through its own native interface:

| Agent | Default wake | Fallbacks | Details |
|---|---|---|---|
| Claude Code | Push into the session's inbox socket | Plugin monitor, channel | [docs/agents/claude-code.md](docs/agents/claude-code.md) |
| Antigravity | Push with `agy agentapi send-message` | Background listener, PreInvocation hook | [docs/agents/antigravity.md](docs/agents/antigravity.md) |
| opencode | Plugin prompts the session (`ctx.session.prompt`) | none | [docs/agents/opencode.md](docs/agents/opencode.md) |
| Codex CLI | Push with `codex queue --resume` | none | [docs/agents/codex.md](docs/agents/codex.md) |
| GitHub Copilot CLI | Extension wakes the session (`session.send`, needs `--experimental`) | none | [docs/agents/copilot.md](docs/agents/copilot.md) |
| Pi | Extension wakes the session (`pi.sendUserMessage`) | none | [docs/agents/pi.md](docs/agents/pi.md) |
| Kiro CLI | None (no idle wake); `UserPromptSubmit` hook drains on next turn | none | [docs/agents/kiro.md](docs/agents/kiro.md) |

Delivery is at least once: a message leaves the queue only when it is acked. Senders inside an agent session are checked against it; others are marked `(unverified)`. Names, binding and delivery rules: [docs/concepts.md](docs/concepts.md).

## Commands

| Command | Does |
|---|---|
| `agent-bridge install` / `uninstall` | Set up or remove everything ([docs/install.md](docs/install.md)) |
| `agent-bridge join [name] [--kind k] [--no-push] [--take]` | Bind this session's name (auto by default; a name renames) and register direct delivery. `--kind` when the shell has two agents' session ids, `--no-push` to receive by listening, `--take` to take a name online elsewhere |
| `agent-bridge peers [--all]` | Who is online. Offline peers are counted; `--all` lists everyone |
| `agent-bridge whoami` | This session's peer name |
| `agent-bridge send [--as me] <to> <text>` | Send. Without `--as`, the sender is `shell`, unverified. Pass `-` as the text to read it from stdin |
| `agent-bridge send [--as me] --to-kind <kind> <text>` | Send to the one online peer of that kind that joined from this folder. Refuses if there are none or several. Kiro CLI never shows online, so for `kiro` any joined session counts |
| `agent-bridge marker` | A random heredoc end marker, for agents sending with `send ... - <<'<marker>'` |
| `agent-bridge leave [name \| --session id]` | Unbind a peer and stop its listeners (no arg: this session) |
| `agent-bridge auto-join [on\|off\|ignore\|unignore]` | Auto-join live sessions to the local bridge, with an optional folder ignore list ([docs/install.md](docs/install.md#auto-join)) |
| `agent-bridge status` | Everything, as JSON. Session ids show as tags |
| `agent-bridge restart` | Stop the daemon. The next client starts it |
| `agent-bridge claude [--as name] [claude args]` | Launch Claude Code with a channel instead of the socket |
| `agent-bridge net <sub>` | Networks across machines: `host`, `invite`, `connect`, `status`, `fingerprint`, `verify`, `trust`, `allow`, `share`, `kick`, `set-url`, `leave`, `stop`. `agent-bridge net` lists them |

Agent-side commands, called by skills, hooks and plugins: `listen`, `agy-hook`, `agy-session-start`, `monitor`, `claude-guard`, `claude-session-start`, `claude-session-end`, `opencode-stream`, `opencode-drain`, `copilot-stream`, `copilot-drain`, `pi-stream`, `pi-drain`, `kiro-hook`, `mcp <kind>`, `daemon`. `agent-bridge` with no arguments lists them all.

## Development

```sh
pnpm typecheck     # tsc, strict
pnpm test          # unit tests (src/**/*.test.ts): pure, no I/O
pnpm test:e2e      # build, then end-to-end against dist/cli.js with an isolated daemon
pnpm check         # all three: the gate before calling work done
```

Layout and conventions: [AGENTS.md](AGENTS.md).

## Docs

- [concepts.md](docs/concepts.md): names, binding, delivery, sender check, networks and their trust model
- [install.md](docs/install.md): what install changes, environment overrides, hosting a network
- [agents/](docs/agents/): Claude Code, Antigravity, opencode, Codex CLI, GitHub Copilot CLI, Pi and Kiro CLI, with findings
- [decisions.md](docs/decisions.md): why it works this way, superseded and rejected approaches
- [adding-an-agent.md](docs/adding-an-agent.md): the adapter checklist, and researched next adapters (Gemini CLI, Cursor)
- [live-tests.md](docs/live-tests.md): what was proven in real sessions
- [open-questions.md](docs/open-questions.md)

## FAQ

**Do I need an account or a server?** No. A small daemon runs on your machine and starts when a session needs it. To reach other machines, one of you hosts the network behind your own tunnel.

**What if the other session is closed?** The message waits on disk and arrives when that session comes back. After 7 days away, the name and its messages are dropped.

**Can a message make my agent do something I did not approve?** A message grants no permissions, and your agent is told so. That is guidance, not a lock. Your agent's own permission settings are the hard limit.

**How is this different from apps like T3 Code?** [T3 Code](https://t3.codes) is an app you run your agents in. agent-bridge has no app: it connects the sessions you already have open in their own terminals. Want one interface for every agent? Use an app like that.

## Limits

- Adapters exist for Claude Code, Antigravity, opencode, Codex CLI, GitHub Copilot CLI, Pi and Kiro CLI. opencode's v2 plugin API is beta, GitHub Copilot CLI extensions require `--experimental`, Kiro CLI has no idle-session wake API (messages arrive on your next turn), and Antigravity's `agentapi` and Claude's socket line format are undocumented, so each keeps fallbacks where available.
- The opt-in channel path shows a development-channel notice at every launch.
- The sender check is not a security boundary between processes of the same user.
- Networks: until members compare fingerprints, a dishonest host could read their messages. Member levels are guidance the receiving agent follows, not enforcement; the agent's own permission settings are the hard limit.

## License

MIT. See [LICENSE](LICENSE).
