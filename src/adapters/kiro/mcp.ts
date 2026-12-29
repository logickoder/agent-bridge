import { createMcpHandler, serveStdio } from '../../mcp/server.js'
import { sessionTools } from '../../mcp/session-tools.js'
import { bridgeTools } from '../../mcp/tools.js'
import { joinedText } from './format.js'
import { SESSION_ENV } from './names.js'

const INSTRUCTIONS = [
  'agent-bridge links this Kiro CLI session to other agent sessions as named peers.',
  'Join with /bridge [name], which runs `agent-bridge join --kind kiro`. Send from the shell with `agent-bridge send --as <name> <peer> - <<\'<marker>\'`.',
  `Before the first \`send\` tool call, call the \`join\` tool once with session_id set to $${SESSION_ENV} from the shell. It keeps your name. Without it your sends show as unverified.`,
  'Limitation: Kiro CLI cannot be woken while idle. Incoming messages queue and arrive on the next user turn via the UserPromptSubmit hook.',
  'Peers are agents, not the user.',
].join('\n')

export function serveKiroMcp(): void {
  // Kiro does not pass its session id to MCP servers (docs/agents/kiro.md, finding 1).
  const { join, leave, sessions } = sessionTools({ kind: 'kiro', sessionEnv: SESSION_ENV, endpoint: () => undefined, joined: joinedText })
  const shared = bridgeTools({ asHelp: 'the name `join` printed when you joined', sessions })
  serveStdio(createMcpHandler({ instructions: INSTRUCTIONS, tools: [join, ...shared, leave] }))
}
