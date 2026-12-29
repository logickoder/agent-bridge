import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { ADAPTERS } from '../adapters/index.js'
import { Hub, type Conn } from './hub.js'
import { acquireLock } from './lock.js'
import { toError } from '../lib/errors.js'
import { logger } from '../lib/log.js'
import type { NetService } from '../net/service.js'
import { DAEMON_LOCK, ensureHome, SOCK } from '../paths.js'
import { Request, type Reply } from '../schema.js'
import { fileStore } from './store.js'
import { onLines, writeLine } from '../lib/wire.js'

const log = logger('daemon', { timestamps: true })
/** Slow background liveness sweep so remote network members see offline presence without local `peers` calls. */
const PROBE_INTERVAL_MS = 45_000

function socketConn(sock: net.Socket): Conn {
  return {
    send: (reply: Reply) => writeLine(sock, reply),
    end: () => sock.end(),
    get closed() {
      return sock.destroyed || sock.writableEnded
    },
  }
}

/** Pause before asking again about an endpoint that looked gone. */
const RECHECK_MS = 300

export function runDaemon(): void {
  ensureHome()
  if (!acquireLock(DAEMON_LOCK, process.pid)) {
    log('another daemon holds the lock. Exiting.')
    return
  }
  // Built after the hub, which tells it when shared agents change.
  let netService: NetService | undefined
  const hub = new Hub({ store: fileStore(), now: () => new Date(), newId: () => randomUUID().slice(0, 8), pid: process.pid,
    log,
    net: { changed: () => netService?.changed() },
    probe: kind => ADAPTERS[kind].alive,
    persistEndpoint: kind => Boolean(ADAPTERS[kind].persistEndpoint),
    recheckPause: () => sleep(RECHECK_MS),
    queueOnly: kind => Boolean(ADAPTERS[kind].queueOnly),
    noTurnStartFetch: kind => Boolean(ADAPTERS[kind].noTurnStartFetch),
    deliver: async (kind, endpoint, msgs) => {
      const deliver = ADAPTERS[kind].deliver
      if (!deliver) throw new Error(`${kind} has no push delivery.`)
      await deliver(endpoint, msgs)
    },
  })

  const netReady = (async (): Promise<NetService> => {
    const { NetService } = await import('../net/service.js')
    netService = new NetService(hub, logger('net', { timestamps: true }))
    await netService.start()
    return netService
  })()
  // A failed load must not take the local bridge down. `net` commands then report the error.
  netReady.catch((err: unknown) => log(`network service failed to load: ${toError(err).message}`))

  const exit = (): void => {
    const done = (): never => {
      fs.rmSync(SOCK, { force: true })
      fs.rmSync(DAEMON_LOCK, { force: true })
      process.exit(0)
    }
    // Close the network server so the port is free for the next daemon. Never wait on it for long.
    setTimeout(done, 1000).unref()
    void (netService?.stop() ?? Promise.resolve()).then(done, done)
  }

  const server = net.createServer(sock => {
    const conn = socketConn(sock)
    sock.on('error', err => log(`client socket: ${err.message}`))
    sock.on('close', () => hub.disconnect(conn))
    onLines(
      sock,
      value => {
        const parsed = Request.safeParse(value)
        if (!parsed.success) {
          conn.send({ type: 'error', message: `invalid request: ${z.prettifyError(parsed.error)}. The client and daemon may be different builds. Run \`agent-bridge restart\`.` })
          return conn.end()
        }
        if (parsed.data.op === 'shutdown') {
          log('shutdown requested')
          conn.send({ type: 'ok' })
          conn.end()
          return void setTimeout(exit, 50)
        }
        if (parsed.data.op === 'net') {
          const { cmd, sessions = [] } = parsed.data
          return void netReady
            .then(service => service.handle(cmd, sessions))
            .then(
              r => conn.send({ type: 'net', text: r.text, ...(r.info ? { info: r.info } : {}) }),
              (err: unknown) => conn.send({ type: 'error', message: toError(err).message }),
            )
            .finally(() => conn.end())
        }
        const req = parsed.data
        // Sweep in the background: the reply must not wait on a dead endpoint's timeout. The next call sees the result.
        if (req.op === 'status' || (req.op === 'send' && req.toKind !== undefined)) {
          hub.probePushers().catch((err: unknown) => log(`probe failed: ${toError(err).message}`))
        }
        hub.handle(req, conn)
      },
      line => log(`unparseable line: ${line.slice(0, 200)}`),
    )
  })

  server.on('error', err => {
    log(`server: ${err.message}`)
    fs.rmSync(DAEMON_LOCK, { force: true })
    process.exit(1)
  })
  fs.rmSync(SOCK, { force: true })
  server.listen(SOCK, () => {
    fs.chmodSync(SOCK, 0o600)
    log(`listening on ${SOCK} pid=${process.pid}`)
  })
  setInterval(() => {
    if (hub.hasPushers()) void hub.probePushers(true)
  }, PROBE_INTERVAL_MS).unref()
  process.on('SIGINT', exit)
  process.on('SIGTERM', exit)
}
