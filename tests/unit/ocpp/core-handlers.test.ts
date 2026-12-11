import { describe, expect, it, vi } from 'vitest'

import { coreHandlers } from '../../../apps/server/src/ocpp/core-handlers.js'
import { dispatchFrame } from '../../../apps/server/src/ocpp/dispatch.js'
import {
  type CallResultFrame,
  type CallFrame,
  MessageType,
} from '../../../apps/server/src/ocpp/frames.js'
import {
  CONNECTOR_STATUSES,
  type StatusReport,
} from '../../../apps/server/src/ocpp/handler-status-notification.js'
import type { HandlerContext, HandlerTable } from '../../../apps/server/src/ocpp/handlers.js'
import { DEFAULT_HEARTBEAT_INTERVAL } from '../../../apps/server/src/ocpp/handler-boot-notification.js'

const RECEIVED_AT = new Date('2026-12-11T09:00:00.000Z')

const context = {
  identity: 'CS-1',
  connection: { identity: 'CS-1' },
  receivedAt: RECEIVED_AT,
} as unknown as HandlerContext

const call = (action: string, payload: Record<string, unknown> = {}): CallFrame => ({
  type: MessageType.Call,
  id: 'm1',
  action,
  payload,
})

/** Dispatch through the real gate, so the reply is schema-checked as in production. */
const answer = async (
  action: string,
  payload: Record<string, unknown> = {},
  handlers: HandlerTable = coreHandlers()
): Promise<Record<string, unknown>> => {
  const reply = await dispatchFrame(call(action, payload), handlers, context)
  expect(reply?.type, `expected ${action} to be answered, got ${JSON.stringify(reply)}`).toBe(
    MessageType.CallResult
  )
  return (reply as CallResultFrame).payload
}

const BOOT = { chargePointVendor: 'Turing', chargePointModel: 'TC-1' }

describe('the three actions Phase 0 answers', () => {
  it('registers exactly three handlers', () => {
    expect([...coreHandlers().keys()].sort()).toEqual([
      'BootNotification',
      'Heartbeat',
      'StatusNotification',
    ])
  })

  it('still answers NotSupported for everything else', async () => {
    const reply = await dispatchFrame(call('Authorize', { idTag: 'TAG1' }), coreHandlers(), context)
    expect(reply?.type).toBe(MessageType.CallError)
  })
})

describe('BootNotification', () => {
  it('accepts the charger', async () => {
    expect(await answer('BootNotification', BOOT)).toMatchObject({ status: 'Accepted' })
  })

  it('returns the real time, not a placeholder', async () => {
    // The charger sets its own clock from this, and every timestamp it sends
    // afterwards derives from it.
    const before = Date.now()
    const { currentTime } = await answer('BootNotification', BOOT)
    const reported = Date.parse(currentTime as string)
    expect(reported).toBeGreaterThanOrEqual(before - 1000)
    expect(reported).toBeLessThanOrEqual(Date.now() + 1000)
  })

  it('returns the default heartbeat interval', async () => {
    expect(await answer('BootNotification', BOOT)).toMatchObject({
      interval: DEFAULT_HEARTBEAT_INTERVAL,
    })
  })

  it('defaults to five minutes', () => {
    // Pinned to the number, not to the constant: a charger adopts this period
    // and we notice it has gone quiet on this cadence, so the value is a
    // decision rather than an implementation detail.
    expect(DEFAULT_HEARTBEAT_INTERVAL).toBe(300)
  })

  it('honours a configured interval', async () => {
    const handlers = coreHandlers({ heartbeatIntervalSeconds: 60 })
    expect(await answer('BootNotification', BOOT, handlers)).toMatchObject({ interval: 60 })
  })

  it('uses an injected clock exactly', async () => {
    const handlers = coreHandlers({ now: () => RECEIVED_AT })
    expect(await answer('BootNotification', BOOT, handlers)).toMatchObject({
      currentTime: '2026-12-11T09:00:00.000Z',
    })
  })

  it('accepts a charger that sends only the two required fields', async () => {
    expect(await answer('BootNotification', BOOT)).toHaveProperty('status', 'Accepted')
  })

  it('accepts a fully populated BootNotification', async () => {
    const payload = {
      ...BOOT,
      chargePointSerialNumber: 'CP-1',
      chargeBoxSerialNumber: 'CB-1',
      firmwareVersion: '1.2.3',
      iccid: '',
      imsi: '',
      meterType: 'AC',
      meterSerialNumber: 'M-1',
    }
    expect(await answer('BootNotification', payload)).toMatchObject({ status: 'Accepted' })
  })

  it('returns nothing the response schema forbids', async () => {
    // Dispatch validates our reply, so an extra field would have surfaced as
    // InternalError above. This pins the exact shape.
    expect(Object.keys(await answer('BootNotification', BOOT)).sort()).toEqual([
      'currentTime',
      'interval',
      'status',
    ])
  })
})

describe('Heartbeat', () => {
  it('answers with the current time and nothing else', async () => {
    const payload = await answer('Heartbeat')
    expect(Object.keys(payload)).toEqual(['currentTime'])
    expect(Date.parse(payload.currentTime as string)).not.toBeNaN()
  })

  it('uses an injected clock', async () => {
    const handlers = coreHandlers({ now: () => RECEIVED_AT })
    expect(await answer('Heartbeat', {}, handlers)).toEqual({
      currentTime: '2026-12-11T09:00:00.000Z',
    })
  })

  it('moves forward between beats', async () => {
    let tick = 0
    const handlers = coreHandlers({ now: () => new Date(1_000_000 + tick++ * 1000) })
    const first = await answer('Heartbeat', {}, handlers)
    const second = await answer('Heartbeat', {}, handlers)
    expect(first.currentTime).not.toBe(second.currentTime)
  })
})

describe('StatusNotification', () => {
  const report = { connectorId: 1, errorCode: 'NoError', status: 'Charging' }

  it('acknowledges with an empty payload', async () => {
    // StatusNotificationResponse declares no properties and forbids extras.
    expect(await answer('StatusNotification', report)).toEqual({})
  })

  it('reports what the charger said', async () => {
    const seen: StatusReport[] = []
    const handlers = coreHandlers({ onStatus: r => seen.push(r) })
    await answer('StatusNotification', report, handlers)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toEqual({
      identity: 'CS-1',
      connectorId: 1,
      status: 'Charging',
      errorCode: 'NoError',
      at: RECEIVED_AT,
    })
  })

  it('passes the fault through rather than flattening it to NoError', async () => {
    const seen: StatusReport[] = []
    const handlers = coreHandlers({ onStatus: r => seen.push(r) })
    await answer(
      'StatusNotification',
      { connectorId: 2, errorCode: 'GroundFailure', status: 'Faulted' },
      handlers
    )
    expect(seen[0]).toMatchObject({ errorCode: 'GroundFailure', status: 'Faulted' })
  })

  it('handles connector 0, which is the charge point itself', async () => {
    const seen: StatusReport[] = []
    const handlers = coreHandlers({ onStatus: r => seen.push(r) })
    await answer('StatusNotification', { ...report, connectorId: 0 }, handlers)
    expect(seen[0]?.connectorId).toBe(0)
  })

  it('accepts all nine connector statuses', async () => {
    const seen: StatusReport[] = []
    const handlers = coreHandlers({ onStatus: r => seen.push(r) })
    for (const status of CONNECTOR_STATUSES) {
      await answer('StatusNotification', { ...report, status }, handlers)
    }
    expect(seen.map(r => r.status)).toEqual([...CONNECTOR_STATUSES])
  })

  it('never sees a status the schema rejects', async () => {
    const onStatus = vi.fn()
    const handlers = coreHandlers({ onStatus })
    const reply = await dispatchFrame(
      call('StatusNotification', { ...report, status: 'Vibing' }),
      handlers,
      context
    )
    expect(reply?.type).toBe(MessageType.CallError)
    expect(onStatus).not.toHaveBeenCalled()
  })

  it('still acknowledges when nobody is observing', async () => {
    expect(await answer('StatusNotification', report, coreHandlers())).toEqual({})
  })
})
