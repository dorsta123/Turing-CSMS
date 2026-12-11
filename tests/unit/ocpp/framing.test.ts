import { describe, expect, it } from 'vitest'

import { OcppError } from '../../../apps/server/src/ocpp/errors.js'
import { decode } from '../../../apps/server/src/ocpp/decode.js'
import { encode } from '../../../apps/server/src/ocpp/encode.js'
import {
  type CallErrorFrame,
  type CallFrame,
  type CallResultFrame,
  type Frame,
  MAX_ID_LENGTH,
  MessageType,
  callErrorFor,
} from '../../../apps/server/src/ocpp/frames.js'

/** Decode and assert success, returning the frame. */
const decoded = (raw: string): Frame => {
  const result = decode(raw)
  if (!result.ok) {
    throw new Error(`expected ${raw} to decode, got ${result.error.code}: ${result.error.message}`)
  }
  return result.frame
}

/** Decode and assert failure, returning the id (possibly null) and error. */
const rejected = (raw: string): { id: string | null, error: OcppError } => {
  const result = decode(raw)
  if (result.ok) {
    throw new Error(`expected ${raw} to be rejected, but it decoded`)
  }
  expect(result.error).toBeInstanceOf(OcppError)
  return { id: result.id, error: result.error }
}

const ID = '19223201-5e4d-4a4f-9a3a-1f2b3c4d5e6f'

const CALL: CallFrame = {
  type: MessageType.Call,
  id: ID,
  action: 'BootNotification',
  payload: { chargePointVendor: 'Turing', chargePointModel: 'TC-1' },
}

const CALL_RESULT: CallResultFrame = {
  type: MessageType.CallResult,
  id: ID,
  payload: { status: 'Accepted', currentTime: '2026-12-10T09:00:00Z', interval: 300 },
}

const CALL_ERROR: CallErrorFrame = {
  type: MessageType.CallError,
  id: ID,
  code: 'FormationViolation',
  description: "payload must have required property 'chargePointModel'",
  details: { action: 'BootNotification' },
}

describe('round trips', () => {
  it('survives a CALL', () => {
    expect(decoded(encode(CALL))).toEqual(CALL)
  })

  it('survives a CALLRESULT', () => {
    expect(decoded(encode(CALL_RESULT))).toEqual(CALL_RESULT)
  })

  it('survives a CALLERROR', () => {
    expect(decoded(encode(CALL_ERROR))).toEqual(CALL_ERROR)
  })

  it('produces the wire shape the specification shows', () => {
    expect(JSON.parse(encode(CALL))).toEqual([
      2,
      ID,
      'BootNotification',
      { chargePointVendor: 'Turing', chargePointModel: 'TC-1' },
    ])
    expect(JSON.parse(encode(CALL_RESULT))).toHaveLength(3)
    expect(JSON.parse(encode(CALL_ERROR))).toHaveLength(5)
  })

  it('reads the specification\'s own BootNotification example', () => {
    const frame = decoded(
      '[2,"19223201","BootNotification",{"chargePointVendor":"VendorX","chargePointModel":"SingleSocketCharger"}]'
    )
    expect(frame).toEqual({
      type: 2,
      id: '19223201',
      action: 'BootNotification',
      payload: { chargePointVendor: 'VendorX', chargePointModel: 'SingleSocketCharger' },
    })
  })
})

describe('the messageId', () => {
  it('comes through character for character', () => {
    const frame = decoded(`[3,"${ID}",{}]`)
    expect(frame.id).toBe(ID)
    expect(frame.id).toHaveLength(36)
  })

  it('accepts an id of exactly the maximum length', () => {
    const id = 'x'.repeat(MAX_ID_LENGTH)
    expect(decoded(`[3,"${id}",{}]`).id).toBe(id)
  })

  it('rejects an id one character too long, but still reports it', () => {
    const id = 'x'.repeat(MAX_ID_LENGTH + 1)
    const { id: replyTo, error } = rejected(`[3,"${id}",{}]`)
    // The charger is waiting. It can only match our refusal by the id it used,
    // so the over-long id has to come back out even though it is the problem.
    expect(replyTo).toBe(id)
    expect(error.code).toBe('ProtocolError')
    expect(error.details).toMatchObject({ length: MAX_ID_LENGTH + 1 })
  })

  it('does not treat a numeric id as usable', () => {
    expect(rejected('[2,19223201,"Heartbeat",{}]').id).toBeNull()
  })

  it('does not treat an empty string as a usable id', () => {
    expect(rejected('[2,"","Heartbeat",{}]').id).toBeNull()
  })

  it('does not invent an id when the slot is missing', () => {
    expect(rejected('[2]').id).toBeNull()
  })
})

describe('when nothing can be answered', () => {
  it('reports no id for text that is not JSON', () => {
    const { id, error } = rejected('<html>404 Not Found</html>')
    expect(id).toBeNull()
    expect(error.code).toBe('ProtocolError')
    expect(error.message).toContain('not valid JSON')
  })

  it('reports no id for a truncated message', () => {
    expect(rejected('[2,"19223201","BootNotification",{"chargePointVendor"').id).toBeNull()
  })

  it('reports no id for an empty string', () => {
    expect(rejected('').id).toBeNull()
  })

  it('rejects valid JSON that is not an array', () => {
    for (const raw of ['{"type":2}', '"a string"', '42', 'null', 'true']) {
      const { id, error } = rejected(raw)
      expect(id, raw).toBeNull()
      expect(error.code, raw).toBe('ProtocolError')
    }
  })
})

describe('when a refusal can still be sent', () => {
  it('keeps the id when the message type is unknown', () => {
    const { id, error } = rejected('[5,"19223201",{}]')
    expect(id).toBe('19223201')
    expect(error.details).toMatchObject({ received: 5 })
  })

  it('keeps the id when the type is a string instead of a number', () => {
    expect(rejected('[\"2\",\"19223201\",\"Heartbeat\",{}]').id).toBe('19223201')
  })

  it('keeps the id when a CALL is missing its action and payload', () => {
    const { id, error } = rejected('[2,"19223201"]')
    expect(id).toBe('19223201')
    expect(error.message).toContain('4 elements')
  })

  it('keeps the id when a CALL has too many elements', () => {
    expect(rejected('[2,"19223201","Heartbeat",{},"extra"]').id).toBe('19223201')
  })

  it('keeps the id when a CALLRESULT has the wrong length', () => {
    expect(rejected('[3,"19223201"]').id).toBe('19223201')
    expect(rejected('[3,"19223201",{},"extra"]').id).toBe('19223201')
  })

  it('keeps the id when a CALLERROR has the wrong length', () => {
    expect(rejected('[4,"19223201","ProtocolError","why"]').id).toBe('19223201')
  })

  it('turns a failure straight into a sendable CALLERROR', () => {
    const { id, error } = rejected('[2,"19223201"]')
    expect(id).not.toBeNull()
    const wire: unknown = JSON.parse(encode(callErrorFor(id as string, error)))
    expect(wire).toEqual([4, '19223201', 'ProtocolError', error.message, {}])
  })
})

describe('CALL contents', () => {
  it('rejects an action that is not a string', () => {
    expect(rejected('[2,"19223201",42,{}]').error.message).toContain('non-empty string')
  })

  it('rejects an empty action', () => {
    expect(rejected('[2,"19223201","",{}]').error.message).toContain('non-empty string')
  })

  it('rejects a payload that is an array', () => {
    expect(rejected('[2,"19223201","Heartbeat",[]]').error.details).toMatchObject({
      received: 'array',
    })
  })

  it('rejects a payload that is a scalar', () => {
    for (const raw of ['[2,"i","Heartbeat",5]', '[2,"i","Heartbeat","x"]', '[2,"i","Heartbeat",true]']) {
      expect(rejected(raw).error.message, raw).toContain('object or null')
    }
  })

  it('does not look inside the payload', () => {
    // Nonsense for BootNotification, but a well-formed envelope. Judging the
    // contents is the schema gate's job, and it runs after this.
    const frame = decoded('[2,"19223201","BootNotification",{"nonsense":true}]')
    expect(frame).toMatchObject({ action: 'BootNotification', payload: { nonsense: true } })
  })

  it('accepts an action it has never heard of', () => {
    // Replying NotImplemented is dispatch's decision, not framing's.
    expect(decoded('[2,"19223201","TeleportVehicle",{}]')).toMatchObject({
      action: 'TeleportVehicle',
    })
  })
})

describe('the null payload notation', () => {
  // §4.2.1 allows both `{}` and `null` for an absent payload and recommends
  // `{}`. Chargers send both. Every OCPP schema is type:"object", so null has
  // to become {} here or the gate downstream rejects a legal message.
  it('normalises a null CALL payload', () => {
    expect(decoded('[2,"19223201","Heartbeat",null]').payload).toEqual({})
  })

  it('normalises a null CALLRESULT payload', () => {
    expect(decoded('[3,"19223201",null]').payload).toEqual({})
  })

  it('normalises null CALLERROR details', () => {
    const frame = decoded('[4,"19223201","GenericError","boom",null]')
    expect((frame as CallErrorFrame).details).toEqual({})
  })

  it('leaves a populated payload alone', () => {
    expect(decoded('[3,"19223201",{"status":"Accepted"}]').payload).toEqual({
      status: 'Accepted',
    })
  })
})

describe('CALLERROR contents', () => {
  it('accepts an error code it does not recognise', () => {
    // A charger may use a code we have never seen. Dropping the frame over
    // that would lose the answer to a request we are waiting on.
    const frame = decoded('[4,"19223201","VendorSpecificProblem","odd",{}]')
    expect((frame as CallErrorFrame).code).toBe('VendorSpecificProblem')
  })

  it('rejects a non-string error code', () => {
    expect(rejected('[4,"19223201",42,"why",{}]').error.message).toContain('errorCode')
  })

  it('rejects a non-string description', () => {
    expect(rejected('[4,"19223201","GenericError",42,{}]').error.message).toContain(
      'errorDescription'
    )
  })

  it('accepts an empty description', () => {
    expect((decoded('[4,"19223201","GenericError","",{}]') as CallErrorFrame).description).toBe('')
  })
})

describe('text handling', () => {
  it('preserves non-ASCII text in a payload', () => {
    const payload = { info: 'Überspannung — 過電圧 — перенапряжение' }
    const frame = decoded(encode({ type: MessageType.CallResult, id: ID, payload }))
    expect(frame.payload).toEqual(payload)
  })

  it('preserves characters that need JSON escaping', () => {
    const payload = { info: 'line\nbreak "quoted" back\\slash\ttab' }
    const frame = decoded(encode({ type: MessageType.CallResult, id: ID, payload }))
    expect(frame.payload).toEqual(payload)
  })

  it('tolerates whitespace around the message', () => {
    expect(decoded('  [3,"19223201",{}]\n').id).toBe('19223201')
  })

  it('keeps a payload key called id distinct from the messageId', () => {
    const frame = decoded('[2,"19223201","ClearChargingProfile",{"id":7}]')
    expect(frame.id).toBe('19223201')
    expect(frame.payload).toEqual({ id: 7 })
  })
})

describe('encode refuses to build an unsendable frame', () => {
  it('rejects a missing id', () => {
    expect(() => encode({ ...CALL_RESULT, id: '' })).toThrow(OcppError)
    try {
      encode({ ...CALL_RESULT, id: '' })
    } catch (error) {
      expect((error as OcppError).code).toBe('InternalError')
    }
  })

  it('rejects a CALL with no action', () => {
    expect(() => encode({ ...CALL, action: '' })).toThrow(OcppError)
  })

  it('still echoes an over-long id, because a CALLERROR must match', () => {
    const id = 'x'.repeat(MAX_ID_LENGTH + 10)
    expect(JSON.parse(encode({ ...CALL_ERROR, id }))).toEqual([
      4,
      id,
      CALL_ERROR.code,
      CALL_ERROR.description,
      CALL_ERROR.details,
    ])
  })
})

describe('decode never throws', () => {
  it('returns a result for anything at all', () => {
    const inputs = [
      '',
      ' ',
      'undefined',
      '[',
      '[]',
      '[[]]',
      '[2]',
      '[2,"i"]',
      '[null,null]',
      '{}',
      '[2,"i","A",{},1,2,3]',
      '[-1,"i"]',
      '[2.5,"i","A",{}]',
      '\u0000',
      '[2,"i","A",{"deep":{"deeper":{"deepest":[1,2,3]}}}]',
    ]
    for (const raw of inputs) {
      expect(() => decode(raw), JSON.stringify(raw)).not.toThrow()
      const result = decode(raw)
      if (!result.ok) {
        expect(result.error, JSON.stringify(raw)).toBeInstanceOf(OcppError)
      }
    }
  })
})
