# Kiro CLI

Command and kind id: `kiro`, so peers are named like `myapp-kiro`. Tested live on `kiro-cli` 3.14.0 (V3 engine, free tier), macOS. Code: `src/adapters/kiro/`.

## Receiving and sending

`agent-bridge install` adds `agent-bridge` to `~/.kiro/settings/mcp.json`, writes `~/.kiro/hooks/agent-bridge.json` (`UserPromptSubmit` -> `agent-bridge kiro-hook`), and copies the `/bridge` skill to `~/.kiro/skills/bridge/`.

**Limitation:** Kiro CLI V3 has no native live-session push/wake API. Kiro can send anytime via shell (`agent-bridge send --as <name> <peer> - <<'<marker>'`, verified via `KIRO_SESSION_ID`) or the `send` MCP tool. That one is verified after a `join` tool call with `session_id`, which ties the MCP server to the session. Incoming messages wait in Kiro's queue and are injected into the next user turn as a `<HOOK_INSTRUCTION>` block by `agent-bridge kiro-hook`.

## Findings

1. **Identity:** Shell commands receive `KIRO_SESSION_ID` (`sess_<uuid>`). MCP servers get many `KIRO_*` variables but not that one.
2. **No sandbox block:** Shell commands connect to `~/.agent-bridge/bridge.sock` directly (`agent-bridge peers` and `agent-bridge join --kind kiro` succeed).
3. **No local IPC socket:** `lsof -i -U` on an interactive `kiro-cli chat --v3` session and its Bun AOT child process showed no listening Unix or TCP sockets.
4. **Background shell tool (`start_in_background=true`) does not return immediately:** Tested live in tmux on `3.14.0`. Even with `start_in_background=true`, Kiro kept the turn open in the foreground (`ctrl+b to background`, waited 23.8s for `sleep 18` to exit). Without `start_in_background=true`, `Ctrl+B` printed `This command can't move to the background.` Not viable as an idle-session listener.
5. **`UserPromptSubmit` hook injection:** `~/.kiro/hooks/agent-bridge.json` (`version: "v1"`, `trigger: "UserPromptSubmit"`, no `matcher` needed) runs `agent-bridge kiro-hook`, which drains queued messages and prints them to stdout. Kiro wraps stdout in `<HOOK_INSTRUCTION>...</HOOK_INSTRUCTION>` and injects it into the turn context.
6. **`kiro-cli kmux` (3.12+):** Built-in session multiplexer for Kiro projects (`layout`, `show`, `hide`, `focus`, `swap`, `rename`, `tab`), with internal Kiro-to-Kiro coordination rather than an external message-injection API for `kiro-cli chat`.
7. **ACP (`kiro-cli acp`):** Headless stdio protocol only; wrapping it would replace Kiro's native TUI (out of scope).
