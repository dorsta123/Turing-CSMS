import { describe, expect, it, vi } from 'vitest'

import { dispatchFrame } from '../../../apps/server/src/ocpp/dispatch.js'
import { OcppError } from '../../../apps/server/src/ocpp/errors.js'
import {
  type CallErrorFrame,
  type CallFrame,
  type CallResultFrame,
  MessageType,
} from '../../../apps/server/src/ocpp/frames.js'
import type {
  Handler,
  HandlerContext,
  HandlerTable,
} from '../../../apps/server/src/ocpp/handlers.js'

const context = {
  identity: 'CS-1',
  connection: { identity: 'CS-1' },
  receivedAt: new Date('2026-12-11T09:00:00Z'),
} as unknown as HandlerContext

const call = (action: string, payload: Record<string, unknown> = {}): CallFrame => ({
  type: MessageType.Call,
  id: 'msg-1',
  action,
  payload,
})

const table = (entries: Record<string, Handler>): HandlerTable => new Map(Object.entries(entries))

const BOOT = { chargePointVendor: 'Turing', chargePointModel: 'TC-1' }

const bootReply = (): Record<string, unknown> => ({
  status: 'Accepted',
  currentTime: new Date().toISOString(),
  interval: 300,
})

/** Dispatch and assert a CALLERROR came back, returning it. */
const refusedBy = async (
  frame: CallFrame,
  handlers: HandlerTable = new Map()
): Promise<CallErrorFrame> => {
  const reply = await dispatchFrame(frame, handlers, context)
  expect(reply, 'expected a reply').not.toBeNull()
  expect(reply?.type, 'expected a CALLERROR').toBe(MessageType.CallError)
  return reply as CallErrorFrame
}

describe('something always goes back', () => {
  it('answers an unknown action rather than staying silent', async () => {
    const reply = await dispatchFrame(call('TeleportVehicle'), new Map(), context)
    expect(reply).not.toBeNull()
  })

  it('answers a known action with no handler', async () => {
    const reply = await dispatchFrame(call('BootNotification', BOOT), new Map(), context)
    expect(reply).not.toBeNull()
  })

  it('answers a malformed payload', async () => {
    const reply = await dispatchFrame(call('BootNotification', {}), new Map(), context)
    expect(reply).not.toBeNull()
  })

  it('always replies under the id it was asked', async () => {
    const frame = { ...call('BootNotification', BOOT), id: 'abc-123' }
    const reply = await dispatchFrame(frame, new Map(), context)
    expect(reply?.id).toBe('abc-123')
  })
})

describe('NotImplemented versus NotSupported', () => {
  // Table 7 draws a line a vendor actually uses when diagnosing an
  // integration: not known at all, versus known but not done here.
  it('reports NotImplemented for an action with no schema', async () => {
    const error = await refusedBy(call('TeleportVehicle'))
    expect(error.code).toBe('NotImplemented')
    expect(error.description).toContain('TeleportVehicle')
  })

  it('reports NotSupported for a real action with no handler', async () => {
    const error = await refusedBy(call('BootNotification', BOOT))
    expect(error.code).toBe('NotSupported')
    expect(error.description).toContain('BootNotification')
  })

  it('does not reach the handler table for an unknown action', async () => {
    // Validation runs first, so a handler registered under a name OCPP has
    // never heard of is unreachable. Documented rather than left to surprise.
    const handler = vi.fn()
    const error = await refusedBy(call('TeleportVehicle'), table({ TeleportVehicle: handler }))
    expect(error.code).toBe('NotImplemented')
    expect(handler).not.toHaveBeenCalled()
  })
})

describe('the payload is checked before the handler runs', () => {
  it('refuses a missing required field with FormationViolation', async () => {
    const error = await refusedBy(call('BootNotification', {}))
    expect(error.code).toBe('FormationViolation')
  })

  it('refuses the SAP simulator 41-character serial with PropertyConstraintViolation', async () => {
    const error = await refusedBy(
      call('BootNotification', { ...BOOT, chargeBoxSerialNumber: 'x'.repeat(41) })
    )
    expect(error.code).toBe('PropertyConstraintViolation')
  })

  it('never calls a handler with a payload that failed validation', async () => {
    const handler = vi.fn()
    await refusedBy(call('BootNotification', {}), table({ BootNotification: handler }))
    expect(handler).not.toHaveBeenCalled()
  })
})

describe('running a handler', () => {
  it('returns the handler payload as a CALLRESULT', async () => {
    const reply = await dispatchFrame(
      call('BootNotification', BOOT),
      table({ BootNotification: bootReply }),
      context
    )
    expect(reply?.type).toBe(MessageType.CallResult)
    expect((reply as CallResultFrame).payload).toMatchObject({ status: 'Accepted' })
  })

  it('awaits an async handler', async () => {
    const reply = await dispatchFrame(
      call('BootNotification', BOOT),
      table({ BootNotification: async () => Promise.resolve(bootReply()) }),
      context
    )
    expect(reply?.type).toBe(MessageType.CallResult)
  })

  it('hands the handler the validated payload and the context', async () => {
    const handler = vi.fn(() => bootReply())
    await dispatchFrame(call('BootNotification', BOOT), table({ BootNotification: handler }), context)
    expect(handler).toHaveBeenCalledWith(BOOT, context)
  })
})

describe('when a handler fails', () => {
  it('turns an unexpected throw into InternalError, not silence', async () => {
    const error = await refusedBy(
      call('BootNotification', BOOT),
      table({
        BootNotification: () => {
          throw new Error('null pointer somewhere')
        },
      })
    )
    expect(error.code).toBe('InternalError')
  })

  it('does not leak the internal message to the charger', async () => {
    const error = await refusedBy(
      call('BootNotification', BOOT),
      table({
        BootNotification: () => {
          throw new Error('connection string postgres://user:hunter2@db')
        },
      })
    )
    expect(error.description).not.toContain('hunter2')
    // The cause is still recoverable for the log.
    expect(JSON.stringify(error.details)).toContain('hunter2')
  })

  it('survives a rejected promise', async () => {
    const error = await refusedBy(
      call('BootNotification', BOOT),
      table({ BootNotification: async () => Promise.reject(new Error('async boom')) })
    )
    expect(error.code).toBe('InternalError')
  })

  it('passes an OcppError through unchanged, so a handler can refuse properly', async () => {
    const error = await refusedBy(
      call('BootNotification', BOOT),
      table({
        BootNotification: () => {
          throw new OcppError('SecurityError', 'charger is not provisioned', { identity: 'CS-1' })
        },
      })
    )
    expect(error.code).toBe('SecurityError')
    expect(error.description).toBe('charger is not provisioned')
    expect(error.details).toMatchObject({ identity: 'CS-1' })
  })

  it('survives a handler that throws something that is not an Error', async () => {
    const error = await refusedBy(
      call('BootNotification', BOOT),
      table({
        BootNotification: () => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw 'just a string'
        },
      })
    )
    expect(error.code).toBe('InternalError')
  })
})

describe('our own reply is checked too', () => {
  // A reply that fails its own schema is our defect. Sending it would make us
  // the broken party in someone else's integration.
  it('refuses to send a reply missing required fields', async () => {
    const error = await refusedBy(
      call('BootNotification', BOOT),
      table({ BootNotification: () => ({ status: 'Accepted' }) })
    )
    expect(error.code).toBe('InternalError')
    expect(error.description).toContain('not valid')
  })

  it('refuses to send a reply with a value outside its enum', async () => {
    const error = await refusedBy(
      call('BootNotification', BOOT),
      table({ BootNotification: () => ({ ...bootReply(), status: 'Vibing' }) })
    )
    expect(error.code).toBe('InternalError')
  })

  it('refuses to send a reply with an unexpected field', async () => {
    const error = await refusedBy(
      call('BootNotification', BOOT),
      table({ BootNotification: () => ({ ...bootReply(), debug: true }) })
    )
    expect(error.code).toBe('InternalError')
  })

  it('accepts a reply that satisfies its schema', async () => {
    const reply = await dispatchFrame(
      call('Heartbeat'),
      table({ Heartbeat: () => ({ currentTime: new Date().toISOString() }) }),
      context
    )
    expect(reply?.type).toBe(MessageType.CallResult)
  })
})

describe('only questions get answers', () => {
  // Replying to a reply would bounce between the two parties forever.
  it('says nothing to a CALLRESULT', async () => {
    const reply = await dispatchFrame(
      { type: MessageType.CallResult, id: 'msg-1', payload: { status: 'Accepted' } },
      new Map(),
      context
    )
    expect(reply).toBeNull()
  })

  it('says nothing to a CALLERROR', async () => {
    const reply = await dispatchFrame(
      {
        type: MessageType.CallError,
        id: 'msg-1',
        code: 'GenericError',
        description: 'nope',
        details: {},
      },
      new Map(),
      context
    )
    expect(reply).toBeNull()
  })

  it('does not consult the handler table for a reply', async () => {
    const handler = vi.fn()
    await dispatchFrame(
      { type: MessageType.CallResult, id: 'msg-1', payload: {} },
      table({ BootNotification: handler }),
      context
    )
    expect(handler).not.toHaveBeenCalled()
  })
})
