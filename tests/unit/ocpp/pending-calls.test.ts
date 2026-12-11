import { afterEach, describe, expect, it, vi } from 'vitest'

import { OcppError } from '../../../apps/server/src/ocpp/errors.js'
import { MAX_ID_LENGTH, MessageType } from '../../../apps/server/src/ocpp/frames.js'
import { PendingCalls } from '../../../apps/server/src/ocpp/pending-calls.js'

const result = (id: string, payload: Record<string, unknown>) =>
  ({ type: MessageType.CallResult, id, payload }) as const

const failure = (id: string, code = 'NotSupported', description = 'nope') =>
  ({ type: MessageType.CallError, id, code, description, details: {} }) as const

const GOOD_CONFIG = { configurationKey: [{ key: 'HeartbeatInterval', readonly: false, value: '300' }] }

describe('issuing ids', () => {
  it('gives every call a distinct id', () => {
    const pending = new PendingCalls()
    const ids = new Set(Array.from({ length: 200 }, () => pending.open('Heartbeat').id))
    expect(ids.size).toBe(200)
  })

  it('uses ids of exactly the maximum legal length', () => {
    // A UUID is 36 characters, the specification's cap. If anything downstream
    // truncates a messageId, it fails here rather than in production.
    const { id } = new PendingCalls().open('Heartbeat')
    expect(id).toHaveLength(MAX_ID_LENGTH)
  })

  it('counts what is outstanding', () => {
    const pending = new PendingCalls()
    expect(pending.size).toBe(0)
    pending.open('Heartbeat')
    pending.open('Heartbeat')
    expect(pending.size).toBe(2)
  })
})

describe('matching an answer to its question', () => {
  it('resolves the right call when two are outstanding', async () => {
    const pending = new PendingCalls()
    const first = pending.open('GetConfiguration')
    const second = pending.open('GetConfiguration')

    // Answered out of order, which is what a single pipe allows.
    pending.accept(result(second.id, { unknownKey: ['B'] }))
    pending.accept(result(first.id, { unknownKey: ['A'] }))

    expect(await first.answer).toEqual({ unknownKey: ['A'] })
    expect(await second.answer).toEqual({ unknownKey: ['B'] })
  })

  it('forgets a call once it is answered', () => {
    const pending = new PendingCalls()
    const { id, answer } = pending.open('GetConfiguration')
    void answer.catch(() => undefined)
    expect(pending.accept(result(id, GOOD_CONFIG))).toBe(true)
    expect(pending.size).toBe(0)
  })

  it('reports an unmatched reply rather than throwing', () => {
    const pending = new PendingCalls()
    expect(pending.accept(result('never-issued', {}))).toBe(false)
    expect(pending.accept(failure('never-issued'))).toBe(false)
  })

  it('ignores a second reply to the same id', async () => {
    const pending = new PendingCalls()
    const { id, answer } = pending.open('GetConfiguration')
    expect(pending.accept(result(id, GOOD_CONFIG))).toBe(true)
    expect(pending.accept(result(id, { unknownKey: ['late'] }))).toBe(false)
    expect(await answer).toEqual(GOOD_CONFIG)
  })
})

describe('a CALLERROR answer', () => {
  it('rejects the call with the charger\'s own code', async () => {
    const pending = new PendingCalls()
    const { id, answer } = pending.open('GetConfiguration')
    pending.accept(failure(id, 'NotSupported', 'this charger cannot do that'))
    await expect(answer).rejects.toThrow(OcppError)
    await expect(answer).rejects.toMatchObject({
      code: 'NotSupported',
      message: 'this charger cannot do that',
    })
  })

  it('counts as answered, so the call is forgotten', () => {
    const pending = new PendingCalls()
    const { id, answer } = pending.open('GetConfiguration')
    void answer.catch(() => undefined)
    pending.accept(failure(id))
    expect(pending.size).toBe(0)
  })
})

describe('the charger\'s answer is checked too', () => {
  it('rejects a reply that fails its own response schema', async () => {
    const pending = new PendingCalls()
    const { id, answer } = pending.open('GetConfiguration')
    // `readonly` is required on each configurationKey entry.
    pending.accept(result(id, { configurationKey: [{ key: 'HeartbeatInterval' }] }))
    await expect(answer).rejects.toThrow(OcppError)
  })

  it('rejects a reply with an unexpected field', async () => {
    const pending = new PendingCalls()
    const { id, answer } = pending.open('GetConfiguration')
    pending.accept(result(id, { ...GOOD_CONFIG, surprise: true }))
    await expect(answer).rejects.toMatchObject({ code: 'FormationViolation' })
  })

  it('accepts a valid reply', async () => {
    const pending = new PendingCalls()
    const { id, answer } = pending.open('GetConfiguration')
    pending.accept(result(id, GOOD_CONFIG))
    expect(await answer).toEqual(GOOD_CONFIG)
  })
})

describe('timing out', () => {
  it('rejects a call that is never answered', async () => {
    const pending = new PendingCalls(20)
    const { answer } = pending.open('GetConfiguration')
    await expect(answer).rejects.toMatchObject({ code: 'GenericError' })
    await expect(answer).rejects.toThrow('not answered within 20 ms')
  })

  it('names the action and the timeout in the error', async () => {
    const pending = new PendingCalls(20)
    const { answer } = pending.open('TriggerMessage')
    await expect(answer).rejects.toMatchObject({
      details: expect.objectContaining({ action: 'TriggerMessage', timeoutMs: 20 }),
    })
  })

  it('forgets the call, so a late reply finds nothing', async () => {
    const pending = new PendingCalls(20)
    const { id, answer } = pending.open('GetConfiguration')
    await expect(answer).rejects.toThrow()
    expect(pending.size).toBe(0)
    // The late reply must be reported as unmatched, not crash and not resolve
    // a promise that already rejected.
    expect(pending.accept(result(id, GOOD_CONFIG))).toBe(false)
  })

  it('does not time out a call that was answered in time', async () => {
    const pending = new PendingCalls(50)
    const { id, answer } = pending.open('GetConfiguration')
    pending.accept(result(id, GOOD_CONFIG))
    expect(await answer).toEqual(GOOD_CONFIG)
    // Wait past the deadline; the cleared timer must not fire on a settled call.
    await new Promise(resolve => setTimeout(resolve, 80))
    expect(pending.size).toBe(0)
  })

  it('times out only the call that expired', async () => {
    const slow = new PendingCalls(30)
    const first = slow.open('GetConfiguration')
    const second = slow.open('GetConfiguration')
    slow.accept(result(second.id, GOOD_CONFIG))
    expect(await second.answer).toEqual(GOOD_CONFIG)
    await expect(first.answer).rejects.toThrow('not answered')
  })
})

describe('the timers behind it', () => {
  // A CSMS holds a socket open for months. A timer left behind on every call
  // it ever made is a leak that only shows up in production, so the count is
  // asserted directly rather than inferred from behaviour.
  afterEach(() => {
    vi.useRealTimers()
  })

  it('leaves nothing scheduled once a call is answered', () => {
    vi.useFakeTimers()
    const pending = new PendingCalls()
    const { id, answer } = pending.open('GetConfiguration')
    void answer.catch(() => undefined)
    expect(vi.getTimerCount()).toBe(1)
    pending.accept(result(id, GOOD_CONFIG))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('leaves nothing scheduled once a call is refused', () => {
    vi.useFakeTimers()
    const pending = new PendingCalls()
    const { id, answer } = pending.open('GetConfiguration')
    void answer.catch(() => undefined)
    pending.accept(failure(id))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('leaves nothing scheduled after cancelAll', () => {
    vi.useFakeTimers()
    const pending = new PendingCalls()
    for (const action of ['GetConfiguration', 'TriggerMessage', 'Reset']) {
      void pending.open(action).answer.catch(() => undefined)
    }
    expect(vi.getTimerCount()).toBe(3)
    pending.cancelAll('gone')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not hold the process open while it waits', () => {
    // An idle CSMS must be able to exit. Without unref, a process with nothing
    // left to do would linger for up to the full timeout per outstanding call.
    const scheduled = vi.spyOn(globalThis, 'setTimeout')
    try {
      const pending = new PendingCalls()
      void pending.open('GetConfiguration').answer.catch(() => undefined)
      const timer = scheduled.mock.results[0]?.value as NodeJS.Timeout
      expect(timer.hasRef()).toBe(false)
      pending.cancelAll('done')
    } finally {
      scheduled.mockRestore()
    }
  })
})

describe('cancelling everything', () => {
  it('rejects every outstanding call with the reason given', async () => {
    const pending = new PendingCalls()
    const first = pending.open('GetConfiguration')
    const second = pending.open('TriggerMessage')
    pending.cancelAll('CS-1 disconnected')
    await expect(first.answer).rejects.toThrow('CS-1 disconnected')
    await expect(second.answer).rejects.toThrow('CS-1 disconnected')
    expect(pending.size).toBe(0)
  })

  it('is safe with nothing outstanding', () => {
    const pending = new PendingCalls()
    expect(() => pending.cancelAll('nothing to do')).not.toThrow()
  })

  it('leaves no timer able to fire afterwards', async () => {
    const pending = new PendingCalls(20)
    const { answer } = pending.open('GetConfiguration')
    pending.cancelAll('gone')
    await expect(answer).rejects.toThrow('gone')
    // If cancelAll had left the timer running, this promise would be rejected
    // twice — harmless but a sign the timer was not cleared.
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(pending.size).toBe(0)
  })
})
