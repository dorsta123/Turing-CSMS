import { describe, expect, it } from 'vitest'

import {
  MISSED_HEARTBEATS,
  OFFLINE_GRACE_S,
  hasGoneQuiet,
  silenceLimitMs,
} from '../../../apps/server/src/registry/silence.js'

const AT = new Date('2026-12-14T12:00:00.000Z')

/** A charger last heard from `ms` before `AT`. */
const lastHeard = (ms: number, heartbeatIntervalS = 300) => ({
  lastSeenAt: new Date(AT.getTime() - ms).toISOString(),
  heartbeatIntervalS,
})

describe('how long silence is allowed to last', () => {
  it('allows two missed heartbeats plus a grace period', () => {
    expect(silenceLimitMs(300)).toBe((300 * 2 + 60) * 1000)
  })

  it('scales with the charger\'s own interval', () => {
    // At 10 seconds a minute of silence is six missed heartbeats; at an hour
    // it is nothing at all. One number for the fleet cannot be both.
    expect(silenceLimitMs(10)).toBeLessThan(silenceLimitMs(3600))
    expect(silenceLimitMs(3600)).toBe((3600 * 2 + 60) * 1000)
  })

  it('leaves room even at the shortest interval OCPP allows us to set', () => {
    // The multiplier alone would give 20 seconds, which a slow mobile
    // connection loses to jitter.
    expect(silenceLimitMs(10)).toBeGreaterThanOrEqual(OFFLINE_GRACE_S * 1000)
  })

  it('tolerates more than one missed heartbeat', () => {
    // One late heartbeat is ordinary. Declaring a charger gone for it would
    // flap every fleet with a lossy link.
    expect(MISSED_HEARTBEATS).toBeGreaterThan(1)
  })
})

describe('deciding a charger has gone quiet', () => {
  it('leaves a charger that just spoke alone', () => {
    expect(hasGoneQuiet(lastHeard(0), AT)).toBe(false)
  })

  it('leaves a charger one missed heartbeat behind alone', () => {
    expect(hasGoneQuiet(lastHeard(301_000), AT)).toBe(false)
  })

  it('presumes a charger gone once past the limit', () => {
    expect(hasGoneQuiet(lastHeard(660_001), AT)).toBe(true)
  })

  it('spares a charger exactly at the limit', () => {
    // The boundary goes to the charger: being precisely on time is not
    // evidence of being gone.
    expect(hasGoneQuiet(lastHeard(660_000), AT)).toBe(false)
    expect(hasGoneQuiet(lastHeard(660_001), AT)).toBe(true)
  })

  it('reads the limit from the charger in hand', () => {
    const quiet = 120_000
    expect(hasGoneQuiet({ ...lastHeard(quiet, 10) }, AT)).toBe(true)
    expect(hasGoneQuiet({ ...lastHeard(quiet, 300) }, AT)).toBe(false)
  })

  it('presumes a charger with no last-seen time gone', () => {
    // It claims to be online with nothing to support it. Sparing it would
    // make the row permanently immune to the watchdog.
    expect(hasGoneQuiet({ lastSeenAt: null, heartbeatIntervalS: 300 }, AT)).toBe(true)
  })

  it('presumes a charger with an unreadable last-seen time gone', () => {
    expect(hasGoneQuiet({ lastSeenAt: 'last tuesday', heartbeatIntervalS: 300 }, AT)).toBe(true)
  })

  it('leaves a charger that somehow spoke in the future alone', () => {
    // Clock skew is the registry's problem, not the watchdog's; what matters
    // here is that a future timestamp does not read as silence.
    expect(hasGoneQuiet(lastHeard(-86_400_000), AT)).toBe(false)
  })
})
