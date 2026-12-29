# GitHub Copilot CLI

Command and kind id: `copilot`, so peers are named like `myapp-copilot`. Tested live on GitHub Copilot CLI 1.0.129, macOS. Code: `src/adapters/copilot/`.

## Receiving and sending

`agent-bridge install` copies the standalone extension (`extension.json` + `extension.mjs`) to `~/.copilot/extensions/agent-bridge/`. Because `extension.json` declares request-driven activation (`"schemaVersion": 1`, `"initialization": "module"`), the extension stays dormant in non-bridge sessions until `bridge_join` (or another bridge tool) is called.

After `bridge_join`, the extension starts `agent-bridge copilot-stream` with `COPILOT_AGENT_SESSION_ID` set to `session.sessionId`. Each incoming message arrives as a JSON line and is pushed into the live session with `session.send({ prompt })`, waking an idle session in place. Messages sent with `--no-wake` are drained on `onUserPromptSubmitted` via `agent-bridge copilot-drain` and returned as `additionalContext`.

## Findings

1. **Identity:** Shell commands receive `COPILOT_AGENT_SESSION_ID` (UUID) and `COPILOT_CLI=1`. Inside the extension, `session.sessionId` exposes the same ID directly.
2. **Working directory (`process.cwd()` vs `session.workspacePath`):** `session.workspacePath` points to Copilot's `~/.copilot/session-state/<uuid>` directory, not the user's repo folder. The extension uses `process.cwd()` so auto-naming (`<folder>-copilot`) and `--to-kind copilot` match the project folder.
3. **Wake (Extension API):** `joinSession()` from `@microsoft/copilot-sdk/extension` (auto-resolved by Copilot CLI) returns a session handle with `send({ prompt })`, which wakes an idle interactive TUI in place.
4. **Experimental flag:** Extensions currently require `--experimental` (or `/settings experimental on`, saved across sessions) and a one-time launch approval prompt.
5. **One source for the tools:** Copilot advertises the tools in `extension.json` without starting the extension, and refuses a call when the registered tools differ. `extension.mjs` reads the same file (`import.meta.url`) and adds the handlers.
6. **Turn-start cap:** Copilot waits for `onUserPromptSubmitted`, so the drain gives up after 1.5 s and the messages stay queued.
7. **Stream restart:** If `copilot-stream` dies without saying why, the extension starts it again after 1 s, doubling to 30 s until a message arrives. A stream that was stopped or taken over prints a notice first and stays down.
