import { randomBytes } from 'node:crypto'
import net from 'node:net'
import { describe, expect, it } from 'vitest'
import { b64u, generateEd25519, generateX25519 } from './crypto.js'
import { newToken } from './invite.js'
import type { Invite } from './schema.js'
import { joinOverHttp } from './transport-http.js'

describe('joinOverHttp', () => {
  it('says why the host was unreachable when every address failed', async () => {
    const invite: Invite = {
      v: 1,
      net: 'team',
      netId: b64u.encode(randomBytes(16)),
      url: 'https://abc.trycloudflare.com',
      hx: b64u.encode(generateX25519().pub),
      he: b64u.encode(generateEd25519().pub),
      token: newToken(),
      exp: '2027-01-02T10:00:00.000Z',
    }
    const timedOut = Object.assign(new Error('connect ETIMEDOUT 192.0.2.1:443'), { code: 'ETIMEDOUT' })
    const post = (): Promise<never> => Promise.reject(new TypeError('fetch failed', { cause: new AggregateError([timedOut], '') }))
    await expect(joinOverHttp(invite, { x: generateX25519(), e: generateEd25519() }, undefined, post)).rejects.toThrow(
      /fetch failed \(connect ETIMEDOUT 192\.0\.2\.1:443\)\. .*this machine's network/,
    )
  })

  it('gives each address longer to connect than a slow VPN needs', () => {
    expect(net.getDefaultAutoSelectFamilyAttemptTimeout()).toBeGreaterThanOrEqual(2500)
  })
})
