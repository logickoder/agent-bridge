# Codex CLI

Command and kind id: `codex`, so peers are named like `myapp-codex`. Tested live on Codex CLI 0.180.0 (ChatGPT Free, `gpt-6-luna`), macOS. Code: `src/adapters/codex/`.

## Receiving and sending

`agent-bridge install` adds `[mcp_servers.agent-bridge]` (`agent-bridge mcp codex`) to `~/.codex/config.toml` and copies the `/bridge` skill to `~/.codex/skills/bridge/`.

Under macOS seatbelt (`read-only` and `workspace-write`), Codex shell commands cannot connect to `~/.agent-bridge/bridge.sock` (`EPERM`). The stdio MCP server runs outside seatbelt, so `agent-bridge mcp codex` exposes `join`, `inbox` and `leave` alongside the shared `send` and `peers` tools. Codex names the calling thread in every tool request (finding 1), so `join` binds the peer name to that thread, `send` calls are verified, and `leave` ends the right one. A Codex that does not name it falls back to `session_id`, which the agent reads from `$CODEX_THREAD_ID` in its shell. `join` registers a push endpoint `{ thread, codex }`, plus `codexHome` when `CODEX_HOME` is set.

When a message arrives, the daemon pushes it into the live thread with `codex queue --thread <id> --message=<text> --resume` (no shell). Because the endpoint holds no credentials, `persistEndpoint: true` keeps it across daemon restarts, and `alive()` checks two things: that the app-server's control socket accepts connections, and that the thread's lock file (`~/.codex/thread-writer-locks/<thread>.lock`) still exists (finding 7).

Messages sent with `--no-wake`, and those left behind by a failed delivery, wait in the queue. Codex has no turn-start hook that works without the user's approval (finding 5), so every bridge tool result shows what waits, and `inbox` does only that. A Codex session that calls no bridge tool sees them with the next message that wakes it. `noTurnStartFetch` marks this, and the send result tells the sender.

Install replaces only `command` and `args` in our `config.toml` entry and adds `env_vars` when it is missing. Anything the user added stays. Uninstall also removes the tables under ours, because Codex does not start with `[mcp_servers.agent-bridge.env]` left alone.

## Findings

1. **Identity:** Shell commands receive `CODEX_THREAD_ID` and `CODEX_SESSION_ID` (same UUID). Local stdio MCP servers receive neither, but each `tools/call` request carries `_meta.threadId` and `_meta.sessionId`. MCP servers start with a bare environment (`HOME`, `PATH`, `USER` and a few more). `env_vars = ["CODEX_HOME"]` in the server's entry passes that variable on, and a variable that is not set is skipped.
2. **Wake (`codex queue`):** Interactive Codex TUI auto-starts the local app-server daemon (`~/.codex/app-server-control/app-server-control.sock`, symlinked into `/private/tmp/codex-daemon-<uid>/`). `codex queue --thread <id> --message=<text> --resume` wakes an idle live TUI in place and renders the message and reply directly in the thread. Passing `--message=<text>` as one argv element prevents messages starting with `-` from being parsed as flags.
3. **Seatbelt blocks `bridge.sock`:** Shell commands under `CODEX_SANDBOX=seatbelt` fail with `connect EPERM ~/.agent-bridge/bridge.sock`. Routing `join`, `leave`, `send`, and `peers` through the MCP server avoids any sandbox weakening.
4. **MCP tool approvals:** Under `--ask-for-approval never`, Codex rejects MCP tool calls (`join`/`send`). Under default `on-request` mode, the user approves the MCP tool call interactively.
5. **Hooks (for future `--no-wake` / auto-join):** `~/.codex/hooks.json` (`SessionStart`, `UserPromptSubmit`) runs outside seatbelt and receives `session_id` + `cwd` on stdin, but requires persisted hook trust (or `--dangerously-bypass-hook-trust`). Not installed by default so non-bridge sessions stay untouched.
6. **Free testing:** ChatGPT Free works with `codex login` (`gpt-6-luna`). Fallbacks: OpenRouter `:free` via `[model_providers.openrouter]` (`wire_api = "responses"`) or local models via `codex --oss --local-provider lmstudio` / `ollama`.
7. **Closed threads:** One app-server serves every Codex session, so its socket says nothing about a single thread. While a thread is loaded, the app-server holds `~/.codex/thread-writer-locks/<thread>.lock`. About a minute after the TUI closes (`/quit` or a killed terminal), it unloads the thread and removes the file (2026-12-29, 0.180.0), so a closed session shows offline within about two minutes. A message sent before that still goes to `codex queue --resume`. The control socket also answers `thread/loaded/list` over WebSocket with the same result, but its `initialize` puts the caller's name in the app-server's user agent, so the bridge reads the file instead. If the folder is missing, the check answers `unknown` and the session stays listed.
8. **Failed resume:** `codex queue --resume` exits 0 when it cannot resume the thread. It prints `Warning: message was queued, but could not resume thread <id>` on stderr. Codex keeps the text and runs it when the thread is next opened with `codex resume` (checked with a message queued to a closed thread). So the bridge counts it as delivered: keeping it would deliver it twice after a rejoin.
