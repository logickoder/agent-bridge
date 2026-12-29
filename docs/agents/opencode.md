# opencode

Command and kind id: `opencode`, so peers are named like `myapp-opencode`. Tested on opencode 2.2.5 (v2 plugin API, beta), macOS. Code: `src/adapters/opencode/`.

## Receiving

The agent-bridge plugin, copied to `~/.config/opencode/plugins/agent-bridge.js`, adds three tools: `bridge_join`, `bridge_send` and `bridge_leave`. Ask opencode to join the bridge and it calls `bridge_join`. After a join, the plugin runs `agent-bridge opencode-stream` for the session and prompts each message into it with `ctx.session.prompt`, which wakes an idle session. The stream exits when opencode does. Messages sent with `--no-wake` wait for the session's next turn: when a joined session starts a turn (`session.execution.started`), the plugin runs `agent-bridge opencode-drain`, adds the text with `ctx.session.synthetic` (finding 7), then acks with `opencode-drain --ack`.

Identity: the tool call's `sessionID`, which the plugin passes to the CLI as `OPENCODE_SESSION_ID`, since opencode exports no session id to processes. The plugin is a standalone file (node built-ins only); naming, queues and acks stay in the CLI.

## Findings

1. **The plugin API is v2, not what the v1 docs describe.** A v1-style `export const X = async (input) => {...}` fails: "Plugin must export a default definition with an id and an effect or setup function." A plain `.js` file exporting `{ id, setup }` loads with no package import.
2. **What a plugin gets.** `setup(ctx)`: `ctx.session` (`prompt`, `synthetic`, `interrupt`, `list`, ...), `ctx.tool.transform` to register tools, `ctx.command`, `ctx.event`, `ctx.shell`, and `ctx.location.directory`. A tool's execute context has `sessionID`, `messageID`, `agent`. No `OPENCODE*` env vars.
3. **`ctx.session.prompt({ sessionID, text })` wakes an idle session.** Spike, 2026-11-02: a prompt scheduled 20s after the turn ended showed in the TUI and was answered. Source: opencode.ai/v2/docs/build/plugins/server.
4. **Plugins run in a background `opencode serve --service` that outlives the TUI.** Live, 2026-11-19 (opencode 2.3.0): after the TUI exited, the service and its `agent-bridge opencode-stream` child kept running. The environment, `AGENT_BRIDGE_HOME` included, is whatever the process that started the service had: a TUI started later with another home joins the service's home.
5. **A model can call a tool several times in one turn.** The free "Big Pickle" model ran three identical `bridge_send` calls for one reply; the bridge delivered each.
6. **v2 event stream (`ctx.event.subscribe`).** Tested live in tmux on opencode 2.4.1 (2026-11-24): events arrive as `{ type, location: { directory }, data: { sessionID, ... } }`. The plugin subscribes to `session.created` (auto-joins when enabled for `ctx.location.directory`) and `session.deleted` (stops the stream and runs `leave --session`).
7. **Turn-start fetch uses undocumented events and `ctx.session.synthetic`.** Neither is in the plugin docs. Tested live in tmux on opencode 2.4.4 (2026-12-07), with a scratch `AGENT_BRIDGE_HOME` and `OPENCODE_CONFIG_DIR`:
   - **Turn start:** the plugin event stream sends `session.execution.started` with `data: { sessionID }` when a turn starts, and `session.execution.succeeded` when it ends. `session.status` (found in the binary) never reaches a plugin: it belongs to the TUI.
   - **Adding text:** `ctx.session.synthetic({ sessionID, text, resume: false })` adds text without starting a turn. The TUI does not show it.
   - **Timing:** a `--no-wake` message sent while the session was idle stayed queued and did not wake it. On the next user turn the plugin fetched and acked it. The text landed during that turn, after the model's first answer: the model saw it in an extra step of the same turn (one `execution.started`) and replied to it there. A later turn quoted the codeword correctly. Cost: one extra model step per turn that has queued messages.
   - **Updates:** an opencode update can change either feature with no notice. The plugin skips the fetch when `synthetic` is missing; messages then wait until a waking message carries them.
   - **Plugin reload:** opencode reloads a changed plugin file in the running service. The reload clears the plugin's joined sessions, so a session must join again.
8. **Stream restart:** If `opencode-stream` dies without saying why, the plugin starts it again after 1 s, doubling to 30 s until a message arrives. A stream that was stopped or taken over prints a notice first and stays down.
