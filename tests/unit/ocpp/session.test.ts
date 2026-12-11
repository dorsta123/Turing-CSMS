import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'

import type { Handler, HandlerTable } from '../../../apps/server/src/ocpp/handlers.js'
import { type Listener, startListener } from '../../../apps/server/src/ocpp/listener.js'
import { attachSession } from '../../../apps/server/src/ocpp/session.js'
import type { WireLogEntry } from '../../../apps/server/src/ocpp/wire-log.js'

const BOOT = '[2,"m1","BootNotification",{"chargePointVendor":"Turing","chargePointModel":"TC-1"}]'

let listener: Listener | undefined

afterEach(async () => {
  await listener?.close()
  listener = undefined
})

interface Harness {
  readonly client: WebSocket
  readonly log: WireLogEntry[]
  readonly ask: (raw: string) => Promise<unknown[]>
  readonly saySomething: (raw: string) => Promise<void>
}

/** Start a listener with sessions attached, and connect one client to it. */
const harness = async (handlers: HandlerTable = new Map()): Promise<Harness> => {
  const log: WireLogEntry[] = []
  listener = await startListener({
    port: 0,
    host: '127.0.0.1',
    onConnect: connection => {
      attachSession(connection, { handlers, log: entry => log.push(entry) })
    },
  })
  const client = await new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${listener?.port ?? 0}/ocpp16/CS-1`, 'ocpp1.6')
    ws.once('open', () => resolve(ws))
    ws.once('error', reject)
  })

  /** Send and wait for the reply frame, failing if none arrives. */
  const ask = async (raw: string): Promise<unknown[]> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`no reply to ${raw}`))
      }, 2000)
      client.once('message', data => {
        clearTimeout(timer)
        resolve(JSON.parse(data.toString()) as unknown[])
      })
      client.send(raw)
    })

  /** Send and confirm nothing comes back. */
  const saySomething = async (raw: string): Promise<void> => {
    let replied = false
    const note = (): void => {
      replied = true
    }
    client.on('message', note)
    client.send(raw)
    await new Promise(resolve => setTimeout(resolve, 150))
    client.off('message', note)
    expect(replied, `expected silence after ${raw}`).toBe(false)
  }

  return { client, log, ask, saySomething }
}

const bootHandler: Handler = () => ({
  status: 'Accepted',
  currentTime: new Date().toISOString(),
  interval: 300,
})

describe('end to end over a real socket', () => {
  it('answers BootNotification when a handler is registered', async () => {
    const { client, ask } = await harness(new Map([['BootNotification', bootHandler]]))
    const [type, id, payload] = await ask(BOOT)
    expect(type).toBe(3)
    expect(id).toBe('m1')
    expect(payload).toMatchObject({ status: 'Accepted', interval: 300 })
    client.close()
  })

  it('answers NotSupported with no handlers registered', async () => {
    // This is 0.4's real shape: the plumbing answers everything correctly
    // before any message does anything useful.
    const { client, ask } = await harness()
    const [type, id, code] = await ask(BOOT)
    expect(type).toBe(4)
    expect(id).toBe('m1')
    expect(code).toBe('NotSupported')
    client.close()
  })

  it('answers NotImplemented for an action OCPP has never heard of', async () => {
    const { client, ask } = await harness()
    const [, , code] = await ask('[2,"m2","TeleportVehicle",{}]')
    expect(code).toBe('NotImplemented')
    client.close()
  })

  it('answers a malformed payload with the specific reason', async () => {
    const { client, ask } = await harness(new Map([['BootNotification', bootHandler]]))
    // Only chargePointModel is missing, so the description has to name it
    // rather than whichever field happens to be reported first.
    const [type, , code, description] = await ask(
      '[2,"m3","BootNotification",{"chargePointVendor":"Turing"}]'
    )
    expect(type).toBe(4)
    expect(code).toBe('FormationViolation')
    expect(description).toContain('chargePointModel')
    client.close()
  })

  it('answers a broken envelope that still carried an id', async () => {
    const { client, ask } = await harness()
    const [type, id, code] = await ask('[2,"m4"]')
    expect(type).toBe(4)
    expect(id).toBe('m4')
    expect(code).toBe('ProtocolError')
    client.close()
  })

  it('answers every message in a burst, matching ids', async () => {
    const { client } = await harness(new Map([['BootNotification', bootHandler]]))
    const ids = ['a', 'b', 'c', 'd', 'e']
    const seen: string[] = []
    const done = new Promise<void>(resolve => {
      client.on('message', data => {
        seen.push((JSON.parse(data.toString()) as [number, string])[1])
        if (seen.length === ids.length) resolve()
      })
    })
    for (const id of ids) {
      client.send(`[2,"${id}","BootNotification",{"chargePointVendor":"T","chargePointModel":"M"}]`)
    }
    await done
    expect(seen.sort()).toEqual(ids)
    client.close()
  })
})

describe('silence only when there is nobody to answer', () => {
  it('says nothing to text that is not JSON, and stays connected', async () => {
    const { client, saySomething } = await harness()
    await saySomething('<html>404</html>')
    expect(client.readyState).toBe(WebSocket.OPEN)
    client.close()
  })

  it('says nothing to a message with no usable id', async () => {
    const { client, saySomething } = await harness()
    await saySomething('[2]')
    expect(client.readyState).toBe(WebSocket.OPEN)
    client.close()
  })

  it('says nothing to a CALLRESULT', async () => {
    const { client, saySomething } = await harness()
    await saySomething('[3,"m1",{"status":"Accepted"}]')
    client.close()
  })

  it('says nothing to a CALLERROR', async () => {
    const { client, saySomething } = await harness()
    await saySomething('[4,"m1","GenericError","why",{}]')
    client.close()
  })
})

describe('surviving abuse', () => {
  it('stays up through a pile of junk and still answers afterwards', async () => {
    const { client, ask } = await harness(new Map([['BootNotification', bootHandler]]))
    for (const junk of ['', ' ', '[', '{}', 'null', '[2,"x"]', '[9,"y",{}]', '[[[]]]', '\u0000']) {
      client.send(junk)
    }
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(client.readyState).toBe(WebSocket.OPEN)
    const [type] = await ask(BOOT)
    expect(type).toBe(3)
    client.close()
  })

  it('keeps answering after a handler has thrown', async () => {
    let first = true
    const flaky: Handler = (payload, context) => {
      if (first) {
        first = false
        throw new Error('boom')
      }
      return bootHandler(payload, context)
    }
    const { client, ask } = await harness(new Map([['BootNotification', flaky]]))
    expect((await ask(BOOT))[2]).toBe('InternalError')
    expect((await ask(BOOT))[0]).toBe(3)
    client.close()
  })

  it('survives a failure in the dispatch path itself', async () => {
    // Everything dispatch can reasonably fail at is already turned into a
    // reply, so reaching the last-resort catch takes a handler table that is
    // itself broken. Without the guard this becomes an unhandled rejection,
    // which kills the process and every other charger connected to it.
    const hostile = new Map<string, Handler>()
    hostile.get = () => {
      throw new Error('the handler table itself is broken')
    }
    const { client, log } = await harness(hostile)
    client.send(BOOT)
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(client.readyState).toBe(WebSocket.OPEN)
    expect(log.some(e => e.reason?.includes('dispatch threw'))).toBe(true)
    client.close()
  })

  it('does not reply to a closed socket', async () => {
    const slow: Handler = async (payload, context) => {
      await new Promise(resolve => setTimeout(resolve, 120))
      return bootHandler(payload, context)
    }
    const { client, log } = await harness(new Map([['BootNotification', slow]]))
    client.send(BOOT)
    client.close()
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(log.some(e => e.reason?.includes('socket closed'))).toBe(true)
  })
})

describe('the wire log', () => {
  it('records both directions', async () => {
    const { client, log, ask } = await harness(new Map([['BootNotification', bootHandler]]))
    await ask(BOOT)
    expect(log.filter(e => e.direction === 'in').length).toBeGreaterThan(0)
    expect(log.filter(e => e.direction === 'out').length).toBe(1)
    client.close()
  })

  it('records the raw text that actually crossed the wire', async () => {
    const { client, log, ask } = await harness(new Map([['BootNotification', bootHandler]]))
    await ask(BOOT)
    expect(log.find(e => e.direction === 'in')?.raw).toBe(BOOT)
    expect(log.find(e => e.direction === 'out')?.raw).toContain('"Accepted"')
    client.close()
  })

  it('names the charger, the action and the id', async () => {
    const { client, log, ask } = await harness(new Map([['BootNotification', bootHandler]]))
    await ask(BOOT)
    const inbound = log.find(e => e.direction === 'in')
    expect(inbound?.identity).toBe('CS-1')
    expect(inbound?.action).toBe('BootNotification')
    expect(inbound?.messageId).toBe('m1')
    client.close()
  })

  it('times the exchange', async () => {
    const { client, log, ask } = await harness(new Map([['BootNotification', bootHandler]]))
    await ask(BOOT)
    expect(log.find(e => e.direction === 'out')?.durationMs).toBeGreaterThanOrEqual(0)
    client.close()
  })

  it('records the outcome of each message', async () => {
    const { client, log, ask, saySomething } = await harness(
      new Map([['BootNotification', bootHandler]])
    )
    await ask(BOOT)
    await saySomething('[3,"m9",{}]')
    await saySomething('not json')
    const outcomes = log.map(e => e.outcome).filter(Boolean)
    expect(outcomes).toContain('answered')
    expect(outcomes).toContain('ignored')
    expect(outcomes).toContain('dropped')
    client.close()
  })

  it('logs an unreadable message before deciding what to do with it', async () => {
    const { client, log, saySomething } = await harness()
    await saySomething('nonsense')
    expect(log[0]?.direction).toBe('in')
    expect(log[0]?.raw).toBe('nonsense')
    expect(log[0]?.reason).toContain('not valid JSON')
    client.close()
  })
})
