import { describe, expect, it } from 'vitest'

import {
  desiredConfig,
  planConfigWrites,
} from '../../../apps/server/src/onboarding/desired-config.js'

const reported = (
  key: string,
  value: string | null,
  readonly = false
) => ({
  chargerId: 1,
  key,
  value,
  readonly,
  readAt: '2026-12-12T15:00:00.000Z',
})

const WANT = [{ key: 'A', value: '1', why: 'because' }]

describe('what we want a charger configured as', () => {
  it('names the configured heartbeat interval', () => {
    const heartbeat = desiredConfig(90).find(k => k.key === 'HeartbeatInterval')
    expect(heartbeat?.value).toBe('90')
  })

  it('gives every value as a string, because OCPP configuration is text', () => {
    expect(desiredConfig(300).every(k => typeof k.value === 'string')).toBe(true)
  })

  it('says why each key is wanted', () => {
    expect(desiredConfig(300).every(k => k.why.length > 0)).toBe(true)
  })

  it('names no key twice', () => {
    const keys = desiredConfig(300).map(k => k.key)
    expect(new Set(keys).size).toBe(keys.length)
  })
})

describe('planning the writes', () => {
  it('writes a key the charger has at a different value', () => {
    const plan = planConfigWrites(WANT, [reported('A', '2')])
    expect(plan.toWrite).toEqual(WANT)
    expect(plan.skipped).toEqual([])
  })

  it('skips a key the charger does not have', () => {
    const plan = planConfigWrites(WANT, [])
    expect(plan.toWrite).toEqual([])
    expect(plan.skipped).toEqual([{ key: 'A', reason: 'unsupported' }])
  })

  it('skips a key the charger says is read-only', () => {
    const plan = planConfigWrites(WANT, [reported('A', '2', true)])
    expect(plan.toWrite).toEqual([])
    expect(plan.skipped).toEqual([{ key: 'A', reason: 'readonly' }])
  })

  it('skips a key that already holds the value', () => {
    const plan = planConfigWrites(WANT, [reported('A', '1')])
    expect(plan.toWrite).toEqual([])
    expect(plan.skipped).toEqual([{ key: 'A', reason: 'already-set' }])
  })

  it('calls a read-only key read-only even when it already matches', () => {
    // The distinction is what the operator reads afterwards: one of these is
    // the charger's rule and the other is just nothing to do.
    const plan = planConfigWrites(WANT, [reported('A', '1', true)])
    expect(plan.skipped).toEqual([{ key: 'A', reason: 'readonly' }])
  })

  it('writes a key the charger reported with no value at all', () => {
    // A key with no value is not a key holding our value.
    const plan = planConfigWrites(WANT, [reported('A', null)])
    expect(plan.toWrite).toEqual(WANT)
  })

  it('compares values exactly', () => {
    expect(planConfigWrites(WANT, [reported('A', ' 1')]).toWrite).toEqual(WANT)
    expect(planConfigWrites([{ key: 'A', value: 'x', why: 'w' }], [reported('A', 'X')]).toWrite)
      .toHaveLength(1)
  })

  it('matches keys exactly, as OCPP configuration keys are case-sensitive', () => {
    expect(planConfigWrites(WANT, [reported('a', '1')]).skipped).toEqual([
      { key: 'A', reason: 'unsupported' },
    ])
  })

  it('ignores keys the charger reported that we did not ask about', () => {
    const plan = planConfigWrites(WANT, [reported('B', '9'), reported('A', '2')])
    expect(plan.toWrite).toEqual(WANT)
    expect(plan.skipped).toEqual([])
  })

  it('keeps the order we wanted the keys in', () => {
    const want = [
      { key: 'A', value: '1', why: 'w' },
      { key: 'B', value: '2', why: 'w' },
      { key: 'C', value: '3', why: 'w' },
    ]
    const plan = planConfigWrites(want, [reported('C', '0'), reported('B', '0'), reported('A', '0')])
    expect(plan.toWrite.map(k => k.key)).toEqual(['A', 'B', 'C'])
  })

  it('accounts for every key, either written or skipped', () => {
    const desired = desiredConfig(300)
    const plan = planConfigWrites(desired, [
      reported('MeterValueSampleInterval', '60'),
      reported('HeartbeatInterval', '1', true),
      reported('AuthorizeRemoteTxRequests', 'true'),
    ])
    expect([...plan.toWrite.map(k => k.key), ...plan.skipped.map(s => s.key)].sort())
      .toEqual(desired.map(k => k.key).sort())
  })
})
