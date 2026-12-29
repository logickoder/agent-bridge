import type { SessionChild } from '../../client/session-child.js'
import { deliveredText } from './format.js'
import { SESSION_ENV } from './names.js'

export const CHILD: SessionChild = { kind: 'opencode', sessionEnv: SESSION_ENV, host: 'plugin', render: deliveredText }
