# Pi

Command and kind id: `pi`, so peers are named like `myapp-pi`. Tested live on `pi-coding-agent` 1.12.0, macOS. Code: `src/adapters/pi/`.

## Receiving and sending

`agent-bridge install` copies the standalone extension (`agent-bridge.ts`) to `~/.pi/agent/extensions/agent-bridge.ts`. Pi loads `.ts` extensions directly with no build step.

The extension registers the `/bridge` slash command (`/bridge [name]`, `/bridge off`) and four tools (`bridge_join`, `bridge_send`, `bridge_peers`, `bridge_leave`). After joining, it starts `agent-bridge pi-stream` with `PI_SESSION_ID` set to `ctx.sessionManager.getSessionId()`. Each incoming message is handed to `pi.sendUserMessage(text)` when idle or `pi.sendUserMessage(text, { deliverAs: 'followUp' })` when busy. Messages sent with `--no-wake` are drained on `before_agent_start` via `agent-bridge pi-drain` and returned as a `message`, which Pi adds to the conversation with the user role. They never go in the system prompt. On `session_shutdown`, the extension stops `pi-stream` and runs `leave --session`.

## Findings

1. **Extension loading:** Plain `.ts` files in `~/.pi/agent/extensions/` load at startup with no build step.
2. **Tool signature:** `pi.registerTool` expects `label`, JSON Schema `parameters`, and `execute(toolCallId, params, signal, onUpdate, ctx)` returning `{ content: [{ type: 'text', text }], details }`.
3. **Identity and cwd:** `ctx.sessionManager.getSessionId()` provides the session UUID, and `ctx.cwd` gives the project folder.
4. **Wake:** `pi.sendUserMessage(text)` wakes an idle Pi TUI session and triggers a turn immediately.
5. **Turn-start cap:** Pi waits for `before_agent_start`, so the drain gives up after 1.5 s and the messages stay queued.
6. **Stream restart:** If `pi-stream` dies without saying why, the extension starts it again after 1 s, doubling to 30 s until a message arrives. A stream that was stopped or taken over prints a notice first and stays down.
