import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { dispatchFrame } from '../../../apps/server/src/ocpp/dispatch.js'
import { MessageType } from '../../../apps/server/src/ocpp/frames.js'
import { registryHandlers } from '../../../apps/server/src/registry/handlers.js'
import { chargerRepo, transactionRepo } from '../../../apps/server/src/db/repo/index.js'
import {
  PROOF_GRACE_MS,
  sweepForUnproven,
} from '../../../apps/server/src/registry/unproven.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase
let chargerId: number

const ANNOUNCED_AT = new Date('2026-12-25T08:00:00.000Z')

beforeEach(() => {
  opened = freshDb()
  chargerId = seedCharger(opened, { identity: 'CS-1', connectorCount: 2 }).id
  // Online, because that is the state every case below assumes: silence from a
  // charger we are still talking to is the only silence that means anything.
  chargerRepo.updateCharger(opened.db, chargerId, { connectionStatus: 'Online' })
})

afterEach(() => {
  opened.close()
})

const announce = (connectorId = 1, at = ANNOUNCED_AT) =>
  transactionRepo.startTransaction(opened.db, {
    chargerId,
    connectorId,
    idTag: 'TAG-A',
    meterStart: 1_000,
    startedAt: at,
    receivedAt: at,
  })

const laterBy = (ms: number) => new Date(ANNOUNCED_AT.getTime() + ms)

/**
 * Without this sweep a phantom sits `Starting` for ever, which is better than
 * `Active` but still not an answer. The charge point will never tell us the
 * charge it announced did not happen, so the silence has to be read as the
 * answer it is.
 */
describe('giving up on a charge that was never proven', () => {
  it('abandons a session that has gone unproven past the grace period', () => {
    const id = announce()

    const abandoned = sweepForUnproven({ db: opened.db }, laterBy(PROOF_GRACE_MS + 1))

    expect(abandoned).toEqual([id])
    expect(transactionRepo.findByOcppId(opened.db, id)?.status).toBe('Abandoned')
  })

  /**
   * A genuine charge is proven within one sample interval, so the grace period
   * has to outlast the slowest of them comfortably. Sweeping too eagerly would
   * abandon charges that are really running.
   */
  it('leaves a session that is still inside the grace period alone', () => {
    const id = announce()

    const abandoned = sweepForUnproven({ db: opened.db }, laterBy(PROOF_GRACE_MS - 1))

    expect(abandoned).toEqual([])
    expect(transactionRepo.findByOcppId(opened.db, id)?.status).toBe('Starting')
  })

  it('leaves a charge that proved itself alone, however long it runs', () => {
    const id = announce()
    transactionRepo.confirmTransaction(opened.db, id)

    sweepForUnproven({ db: opened.db }, laterBy(PROOF_GRACE_MS * 100))

    expect(transactionRepo.findByOcppId(opened.db, id)?.status).toBe('Active')
  })

  it('reports nothing when there is nothing to give up on', () => {
    expect(sweepForUnproven({ db: opened.db }, laterBy(PROOF_GRACE_MS + 1))).toEqual([])
  })

  /**
   * Dated by when the announcement reached us, not by the charger's own
   * timestamp: a charger flushing a buffered StartTransaction after an outage
   * sends the original time, which can be hours old (§6.2), and would be swept
   * away before its own MeterValues had finished arriving.
   */
  it('counts from when the announcement reached us, not from the charger\u2019s clock', () => {
    const id = transactionRepo.startTransaction(opened.db, {
      chargerId,
      connectorId: 1,
      idTag: 'TAG-A',
      meterStart: 1_000,
      startedAt: new Date('2026-12-25T02:00:00.000Z'),
      receivedAt: ANNOUNCED_AT,
    })

    expect(sweepForUnproven({ db: opened.db }, laterBy(PROOF_GRACE_MS - 1))).toEqual([])
    expect(transactionRepo.findByOcppId(opened.db, id)?.status).toBe('Starting')
  })
})

/**
 * The hook exists on the handler; this is the test that the application
 * actually passes it. A promotion path nothing calls is the same defect as no
 * promotion path at all — see D9's event log, which is wired and inert.
 */
describe('a reading arriving through the real handler table', () => {
  it('promotes the session it names', async () => {
    const id = announce(1)

    await dispatchFrame(
      {
        type: MessageType.Call,
        id: 'm1',
        action: 'MeterValues',
        payload: {
          connectorId: 1,
          transactionId: id,
          meterValue: [
            {
              timestamp: ANNOUNCED_AT.toISOString(),
              sampledValue: [{ value: '1500', measurand: 'Energy.Active.Import.Register' }],
            },
          ],
        },
      },
      registryHandlers({ db: opened.db, now: () => ANNOUNCED_AT }),
      { identity: 'CS-1', connection: { chargerId } as never, receivedAt: ANNOUNCED_AT }
    )

    expect(transactionRepo.findByOcppId(opened.db, id)?.status).toBe('Active')
  })
})

/**
 * Silence from a charger we cannot reach is not evidence of anything.
 *
 * `Abandoned` asserts that the charge never began. An offline charger offers a
 * second explanation for the same silence: it may be charging perfectly well
 * and simply unable to tell us — §6.2 has it buffering MeterValues and the
 * StopTransaction and flushing them on reconnect. Concluding the charge never
 * happened would be reading our own deafness as the charger's failure.
 */
describe('a charge announced by a charger that has since gone offline', () => {
  const goOffline = () => {
    chargerRepo.updateCharger(opened.db, chargerId, { connectionStatus: 'Offline' })
  }

  it('is not given up on, however long the silence lasts', () => {
    const id = announce()
    goOffline()

    const abandoned = sweepForUnproven({ db: opened.db }, laterBy(PROOF_GRACE_MS * 10))

    expect(abandoned).toEqual([])
    expect(transactionRepo.findByOcppId(opened.db, id)?.status).toBe('Starting')
  })

  /**
   * The grace period is about the charger having had its chance to speak, so it
   * resumes when the charger can speak again rather than starting over.
   */
  it('is given up on once the charger is back and still says nothing', () => {
    const id = announce()
    goOffline()
    sweepForUnproven({ db: opened.db }, laterBy(PROOF_GRACE_MS * 10))

    chargerRepo.updateCharger(opened.db, chargerId, { connectionStatus: 'Online' })
    const abandoned = sweepForUnproven({ db: opened.db }, laterBy(PROOF_GRACE_MS * 10 + 1))

    expect(abandoned).toEqual([id])
    expect(transactionRepo.findByOcppId(opened.db, id)?.status).toBe('Abandoned')
  })
})
