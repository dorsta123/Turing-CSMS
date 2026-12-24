import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ChargerRecord } from '@turing/shared'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { chargerRepo, transactionRepo } from '../../../apps/server/src/db/repo/index.js'
import {
  SWEEP_EVERY_MS,
  sweepForSilence,
  startWatchdog,
} from '../../../apps/server/src/registry/watchdog.js'
import { PROOF_GRACE_MS } from '../../../apps/server/src/registry/unproven.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase

const AT = new Date('2026-12-14T12:00:00.000Z')
/** Past the limit for a 300s heartbeat (300 × 2 + 60). */
const QUIET_MS = 661_000

beforeEach(() => {
  opened = freshDb()
})

afterEach(() => {
  opened.close()
  vi.useRealTimers()
})

/** An online charger last heard from `quietMs` before `AT`. */
const onlineCharger = (
  identity: string,
  quietMs: number,
  heartbeatIntervalS = 300
): number => {
  const id = seedCharger(opened, { identity, heartbeatIntervalS }).id
  chargerRepo.updateCharger(opened.db, id, {
    connectionStatus: 'Online',
    lastSeenAt: new Date(AT.getTime() - quietMs).toISOString(),
  })
  return id
}

const statusOf = (id: number) => chargerRepo.findChargerById(opened.db, id)?.connectionStatus

describe('one sweep', () => {
  it('marks a charger that has gone quiet Offline', () => {
    const id = onlineCharger('CS-quiet', QUIET_MS)
    sweepForSilence({ db: opened.db }, AT)
    expect(statusOf(id)).toBe('Offline')
  })

  it('leaves a charger that is still talking alone', () => {
    const id = onlineCharger('CS-live', 1_000)
    sweepForSilence({ db: opened.db }, AT)
    expect(statusOf(id)).toBe('Online')
  })

  it('returns the chargers it marked, already showing Offline', () => {
    onlineCharger('CS-quiet', QUIET_MS)
    onlineCharger('CS-live', 1_000)
    const gone = sweepForSilence({ db: opened.db }, AT)
    expect(gone.map(c => c.identity)).toEqual(['CS-quiet'])
    expect(gone[0]?.connectionStatus).toBe('Offline')
  })

  it('announces each charger as it goes', () => {
    const seen: string[] = []
    onlineCharger('CS-a', QUIET_MS)
    onlineCharger('CS-b', QUIET_MS)
    onlineCharger('CS-c', 1_000)
    sweepForSilence({ db: opened.db, onWentOffline: c => seen.push(c.identity) }, AT)
    expect(seen).toEqual(['CS-a', 'CS-b'])
  })

  it('judges each charger by its own interval', () => {
    const brisk = onlineCharger('CS-brisk', 120_000, 10)
    const leisurely = onlineCharger('CS-leisurely', 120_000, 300)
    sweepForSilence({ db: opened.db }, AT)
    expect(statusOf(brisk)).toBe('Offline')
    expect(statusOf(leisurely)).toBe('Online')
  })

  it('does not touch a charger that was already Offline', () => {
    const seen: ChargerRecord[] = []
    const id = seedCharger(opened, { identity: 'CS-gone' }).id
    chargerRepo.updateCharger(opened.db, id, { connectionStatus: 'Offline' })
    const gone = sweepForSilence({ db: opened.db, onWentOffline: c => seen.push(c) }, AT)
    // Re-deciding this every fifteen seconds for a mostly-offline fleet is
    // work that can never change anything.
    expect(gone).toEqual([])
    expect(seen).toEqual([])
  })

  it('does not touch a charger that has never been seen', () => {
    const id = seedCharger(opened, { identity: 'CS-new' }).id
    sweepForSilence({ db: opened.db }, AT)
    expect(statusOf(id)).toBe('NeverSeen')
  })

  it('leaves last_seen_at as it was', () => {
    // It records when we last heard from the charger. Deciding it is gone is
    // not hearing from it.
    const id = onlineCharger('CS-quiet', QUIET_MS)
    const before = chargerRepo.findChargerById(opened.db, id)?.lastSeenAt
    sweepForSilence({ db: opened.db }, AT)
    expect(chargerRepo.findChargerById(opened.db, id)?.lastSeenAt).toBe(before)
  })

  it('leaves registration status and onboarding alone', () => {
    // Going offline says nothing about whether the charger is approved.
    const id = onlineCharger('CS-quiet', QUIET_MS)
    chargerRepo.updateCharger(opened.db, id, {
      registrationStatus: 'Accepted',
      needsOnboarding: true,
    })
    sweepForSilence({ db: opened.db }, AT)
    expect(chargerRepo.findChargerById(opened.db, id)).toMatchObject({
      registrationStatus: 'Accepted',
      needsOnboarding: true,
      connectionStatus: 'Offline',
    })
  })

  it('sweeps an empty fleet without complaint', () => {
    expect(sweepForSilence({ db: opened.db }, AT)).toEqual([])
  })

  it('finds a charger that went quiet only by the time asked about', () => {
    const id = onlineCharger('CS-quiet', 0)
    sweepForSilence({ db: opened.db }, AT)
    expect(statusOf(id)).toBe('Online')
    sweepForSilence({ db: opened.db }, new Date(AT.getTime() + QUIET_MS))
    expect(statusOf(id)).toBe('Offline')
  })
})

describe('sweeping on a timer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  const start = (onWentOffline?: (c: ChargerRecord) => void) =>
    startWatchdog({ db: opened.db, now: () => AT, onWentOffline })

  it('clears out what the last run believed, at once', () => {
    // No socket survives a restart, so a row claiming Online was written by a
    // process that no longer exists.
    const id = onlineCharger('CS-stale', 0)
    const watchdog = start()
    expect(statusOf(id)).toBe('Offline')
    watchdog.stop()
  })

  it('does not wait for a sweep to do it', () => {
    // The first sweep is an interval away, and would in any case spare a
    // charger whose interval has not elapsed — one gone since before the
    // restart would show as online for twice its interval.
    const id = onlineCharger('CS-stale', 0, 3600)
    const watchdog = start()
    expect(statusOf(id)).toBe('Offline')
    watchdog.stop()
  })

  it('sweeps again every interval', () => {
    const watchdog = start()
    const id = onlineCharger('CS-quiet', QUIET_MS)
    expect(statusOf(id)).toBe('Online')
    vi.advanceTimersByTime(SWEEP_EVERY_MS)
    expect(statusOf(id)).toBe('Offline')
    watchdog.stop()
  })

  it('does not sweep before the interval is up', () => {
    const watchdog = start()
    const id = onlineCharger('CS-quiet', QUIET_MS)
    vi.advanceTimersByTime(SWEEP_EVERY_MS - 1)
    expect(statusOf(id)).toBe('Online')
    watchdog.stop()
  })

  it('keeps sweeping', () => {
    const seen: string[] = []
    const watchdog = start(c => seen.push(c.identity))
    onlineCharger('CS-a', QUIET_MS)
    vi.advanceTimersByTime(SWEEP_EVERY_MS)
    onlineCharger('CS-b', QUIET_MS)
    vi.advanceTimersByTime(SWEEP_EVERY_MS)
    expect(seen).toEqual(['CS-a', 'CS-b'])
    watchdog.stop()
  })

  it('stops when told to', () => {
    const watchdog = start()
    const id = onlineCharger('CS-quiet', QUIET_MS)
    watchdog.stop()
    vi.advanceTimersByTime(SWEEP_EVERY_MS * 10)
    expect(statusOf(id)).toBe('Online')
  })

  it('can be stopped twice', () => {
    const watchdog = start()
    watchdog.stop()
    expect(() => { watchdog.stop() }).not.toThrow()
  })

  it('can be swept by hand without waiting', () => {
    const watchdog = start()
    const id = onlineCharger('CS-quiet', QUIET_MS)
    expect(watchdog.sweep().map(c => c.identity)).toEqual(['CS-quiet'])
    expect(statusOf(id)).toBe('Offline')
    watchdog.stop()
  })

  it('does not hold the process open by itself', () => {
    // The listening socket is what keeps the server alive. When that closes,
    // a fifteen-second timer must not be the reason the process lingers.
    // Real timers here on purpose: only a real handle knows whether it refs
    // the event loop, and a fake one counts either way.
    vi.useRealTimers()
    const spy = vi.spyOn(globalThis, 'setInterval')
    const watchdog = startWatchdog({ db: opened.db, now: () => AT, sweepEveryMs: 60_000 })
    const handle = spy.mock.results[0]?.value as NodeJS.Timeout
    expect(handle.hasRef()).toBe(false)
    watchdog.stop()
    spy.mockRestore()
  })

  it('takes its own sweep interval', () => {
    const watchdog = startWatchdog({ db: opened.db, now: () => AT, sweepEveryMs: 1_000 })
    const id = onlineCharger('CS-quiet', QUIET_MS)
    vi.advanceTimersByTime(1_000)
    expect(statusOf(id)).toBe('Offline')
    watchdog.stop()
  })

  it('sweeps often enough to be worth having', () => {
    expect(SWEEP_EVERY_MS).toBeLessThanOrEqual(60_000)
  })
})

/**
 * The two sweeps share a timer deliberately.
 *
 * They answer the same kind of question — what have we stopped hearing about —
 * and a second interval would be a second thing to tune for no gain.
 */
describe('the same sweep that notices silence', () => {
  it('also gives up on a charge that was never proven', () => {
    const chargerId = seedCharger(opened, { identity: 'CS-1' }).id
    const announcedAt = new Date(AT.getTime() - PROOF_GRACE_MS - 1)
    const id = transactionRepo.startTransaction(opened.db, {
      chargerId,
      connectorId: 1,
      idTag: 'TAG-A',
      meterStart: 1_000,
      startedAt: announcedAt,
      receivedAt: announcedAt,
    })

    const watchdog = startWatchdog({ db: opened.db, now: () => AT, sweepEveryMs: 60_000 })
    // Marked Online *after* startWatchdog, which clears stale presence on the
    // way up: a charger reconnecting after a restart is the only way one is
    // Online at all, and an unproven charge is spared until that happens.
    chargerRepo.updateCharger(opened.db, chargerId, { connectionStatus: 'Online' })
    watchdog.sweep()
    watchdog.stop()

    expect(transactionRepo.findByOcppId(opened.db, id)?.status).toBe('Abandoned')
  })
})
