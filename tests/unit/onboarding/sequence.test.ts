import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { chargerRepo, commandRepo, configKeyRepo } from '../../../apps/server/src/db/repo/index.js'
import { OcppError } from '../../../apps/server/src/ocpp/errors.js'
import type { Caller } from '../../../apps/server/src/ocpp/outbound.js'
import { createCommandRunner } from '../../../apps/server/src/onboarding/command-runner.js'
import { desiredConfig } from '../../../apps/server/src/onboarding/desired-config.js'
import {
  type OnboardingReport,
  runOnboarding,
} from '../../../apps/server/src/onboarding/sequence.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase
let chargerId: number
let sent: { action: string, payload: Record<string, unknown> }[]

const NOW = new Date('2026-12-12T15:00:00.000Z')

beforeEach(() => {
  opened = freshDb()
  chargerId = seedCharger(opened, { identity: 'CS-1', connectorCount: 2, heartbeatIntervalS: 300 }).id
  // Onboarding only ever runs for a charger that is connected to us.
  chargerRepo.updateCharger(opened.db, chargerId, { connectionStatus: 'Online' })
  sent = []
})

afterEach(() => {
  opened.close()
})

/** Keys a cooperative charger reports: all four writable, none at our value. */
const FULL_KEYS = [
  { key: 'MeterValueSampleInterval', value: '30', readonly: false },
  { key: 'MeterValuesSampledData', value: 'Energy.Active.Import.Register', readonly: false },
  { key: 'HeartbeatInterval', value: '60', readonly: false },
  { key: 'AuthorizeRemoteTxRequests', value: 'true', readonly: false },
  { key: 'SupportedFeatureProfiles', value: 'Core', readonly: true },
]

interface ChargerBehaviour {
  readonly keys?: readonly { key: string, value?: string, readonly: boolean }[]
  /** Per-action override of what the charger answers. */
  readonly answers?: Record<string, Record<string, unknown> | Error>
}

const chargerLike = (behaviour: ChargerBehaviour = {}): Caller =>
  async (action, payload = {}) => {
    sent.push({ action, payload })
    const override = behaviour.answers?.[action]
    if (override instanceof Error) throw override
    if (override != null) return await Promise.resolve(override)
    if (action === 'GetConfiguration') {
      return await Promise.resolve({ configurationKey: behaviour.keys ?? FULL_KEYS })
    }
    return await Promise.resolve({ status: 'Accepted' })
  }

const onboard = async (behaviour: ChargerBehaviour = {}): Promise<OnboardingReport> => {
  const reports: OnboardingReport[] = []
  const run = createCommandRunner({
    db: opened.db,
    chargerId,
    ask: chargerLike(behaviour),
    now: () => NOW,
  })
  const report = await runOnboarding(
    { db: opened.db, now: () => NOW, onReport: r => reports.push(r) },
    chargerId,
    run
  )
  // The report is both returned and announced, and they must be the same one.
  expect(reports).toEqual([report])
  return report
}

const charger = () => chargerRepo.findChargerById(opened.db, chargerId)
const actions = () => sent.map(s => s.action)

describe('the happy path', () => {
  it('ends with the charger onboarded and Accepted', async () => {
    const report = await onboard()
    expect(report.outcome).toBe('onboarded')
    expect(charger()).toMatchObject({
      registrationStatus: 'Accepted',
      needsOnboarding: false,
      onboardedAt: '2026-12-12T15:00:00.000Z',
    })
  })

  it('runs the steps in order', async () => {
    await onboard()
    expect(actions()[0]).toBe('GetConfiguration')
    expect(actions().filter(a => a === 'ChangeConfiguration').length).toBeGreaterThan(0)
    const firstTrigger = actions().indexOf('TriggerMessage')
    const lastChange = actions().lastIndexOf('ChangeConfiguration')
    expect(lastChange).toBeLessThan(firstTrigger)
  })

  it('asks for every key, by naming none', async () => {
    // With no `key` list a charger returns everything it supports, which is
    // the only way to learn what it supports.
    await onboard()
    expect(sent[0]).toEqual({ action: 'GetConfiguration', payload: {} })
  })

  it('updates our copy of a key the charger accepted', async () => {
    // Otherwise the stored value stays whatever the charger reported minutes
    // ago, and the operator reads a number we have since changed.
    await onboard()
    const stored = configKeyRepo.listConfigKeys(opened.db, chargerId)
    expect(stored.find(k => k.key === 'HeartbeatInterval')?.value).toBe('300')
    expect(stored.find(k => k.key === 'AuthorizeRemoteTxRequests')?.value).toBe('false')
    // Writable, which it must be: a key we just wrote is by definition one
    // the charger accepts writes to.
    expect(stored.find(k => k.key === 'HeartbeatInterval')?.readonly).toBe(false)
  })

  it('can still correct a key that drifts after a run', async () => {
    // Which is what the write-back must not cost us: recording a key we wrote
    // as read-only would make the next run skip it for ever.
    await onboard()
    sent = []
    await onboard({
      keys: [{ key: 'HeartbeatInterval', value: '900', readonly: false }],
    })
    const written = sent
      .filter(s => s.action === 'ChangeConfiguration')
      .map(s => s.payload.key)
    expect(written).toEqual(['HeartbeatInterval'])
  })

  it('leaves our copy alone for a key awaiting a reboot', async () => {
    // The charger is still running on the old value until it restarts, and
    // that is the truth.
    await onboard({ answers: { ChangeConfiguration: { status: 'RebootRequired' } } })
    const stored = configKeyRepo.listConfigKeys(opened.db, chargerId)
    expect(stored.find(k => k.key === 'HeartbeatInterval')?.value).toBe('60')
  })

  it('leaves our copy alone for a key it refused', async () => {
    await onboard({ answers: { ChangeConfiguration: { status: 'Rejected' } } })
    const stored = configKeyRepo.listConfigKeys(opened.db, chargerId)
    expect(stored.find(k => k.key === 'HeartbeatInterval')?.value).toBe('60')
  })

  it('stores every key the charger reported', async () => {
    await onboard()
    const stored = configKeyRepo.listConfigKeys(opened.db, chargerId)
    expect(stored.map(k => k.key).sort()).toEqual(FULL_KEYS.map(k => k.key).sort())
    expect(stored.find(k => k.key === 'SupportedFeatureProfiles')?.readonly).toBe(true)
  })

  it('writes the four values we want', async () => {
    await onboard()
    const written = sent
      .filter(s => s.action === 'ChangeConfiguration')
      .map(s => [s.payload.key, s.payload.value])
    expect(written).toEqual(desiredConfig(300).map(k => [k.key, k.value]))
  })

  it('writes the charger\'s own heartbeat interval, not a fixed one', async () => {
    chargerRepo.updateCharger(opened.db, chargerId, { heartbeatIntervalS: 90 })
    await onboard()
    const heartbeat = sent.find(
      s => s.action === 'ChangeConfiguration' && s.payload.key === 'HeartbeatInterval'
    )
    expect(heartbeat?.payload.value).toBe('90')
  })

  it('re-syncs every connector including zero', async () => {
    // Connector 0 is the charge point itself; its availability is a separate
    // fact from any socket's.
    await onboard()
    const triggered = sent
      .filter(s => s.action === 'TriggerMessage')
      .map(s => s.payload.connectorId)
    expect(triggered).toEqual([0, 1, 2])
    expect(sent.filter(s => s.action === 'TriggerMessage')[0]?.payload.requestedMessage).toBe(
      'StatusNotification'
    )
  })

  it('records every call against one run', async () => {
    const report = await onboard()
    const run = commandRepo.listOnboardingRun(opened.db, report.runId)
    expect(run).toHaveLength(sent.length)
    expect(run.every(c => c.status !== 'Pending')).toBe(true)
  })

  it('gives each run its own id', async () => {
    const first = await onboard()
    const second = await onboard()
    expect(first.runId).not.toBe(second.runId)
  })
})

describe('a charger that cannot do what we asked', () => {
  it('still onboards when it refuses every configuration write', async () => {
    // Real chargers support wildly different subsets. Refusing to onboard one
    // because it lacks a key would make the tool useless against the field.
    const report = await onboard({
      answers: { ChangeConfiguration: new OcppError('NotSupported', 'no', {}) },
    })
    expect(report.outcome).toBe('onboarded')
    expect(charger()?.registrationStatus).toBe('Accepted')
    expect(report.refused.length).toBe(4)
    expect(report.written).toEqual([])
  })

  it('still onboards when it rejects a write outright', async () => {
    const report = await onboard({ answers: { ChangeConfiguration: { status: 'Rejected' } } })
    expect(report.outcome).toBe('onboarded')
    expect(report.refused.length).toBe(4)
  })

  it('still onboards when TriggerMessage is not supported', async () => {
    const report = await onboard({
      answers: { TriggerMessage: new OcppError('NotImplemented', 'no', {}) },
    })
    expect(report.outcome).toBe('onboarded')
    expect(report.statusAsked).toBe(0)
  })

  it('still onboards when it cannot report its configuration at all', async () => {
    const report = await onboard({
      answers: { GetConfiguration: new OcppError('NotSupported', 'no', {}) },
    })
    expect(report.outcome).toBe('onboarded')
    expect(report.configRead).toBe(false)
    expect(charger()?.registrationStatus).toBe('Accepted')
  })

  it('writes nothing it has no key for', async () => {
    // A write that would only earn NotSupported tells us nothing new.
    const report = await onboard({ answers: { GetConfiguration: { configurationKey: [] } } })
    expect(sent.filter(s => s.action === 'ChangeConfiguration')).toHaveLength(0)
    expect(report.outcome).toBe('onboarded')
  })

  it('skips a key the charger says is read-only', async () => {
    await onboard({
      keys: [
        { key: 'HeartbeatInterval', value: '60', readonly: true },
        { key: 'MeterValueSampleInterval', value: '30', readonly: false },
      ],
    })
    const written = sent
      .filter(s => s.action === 'ChangeConfiguration')
      .map(s => s.payload.key)
    expect(written).toEqual(['MeterValueSampleInterval'])
  })

  it('skips a key that already holds the value we wanted', async () => {
    await onboard({
      keys: [
        { key: 'MeterValueSampleInterval', value: '60', readonly: false },
        { key: 'HeartbeatInterval', value: '60', readonly: false },
      ],
    })
    const written = sent
      .filter(s => s.action === 'ChangeConfiguration')
      .map(s => s.payload.key)
    expect(written).toEqual(['HeartbeatInterval'])
  })

  it('ignores a malformed key in the charger\'s own answer', async () => {
    const report = await onboard({
      answers: {
        GetConfiguration: {
          configurationKey: [
            { key: 'Good', value: '1', readonly: false },
            { value: 'no key at all' },
            { key: '', value: 'blank' },
            'not an object',
          ],
        },
      },
    })
    expect(configKeyRepo.listConfigKeys(opened.db, chargerId).map(k => k.key)).toEqual(['Good'])
    expect(report.outcome).toBe('onboarded')
  })

  it('treats a never-answered call as a step that failed, not a run that died', async () => {
    const report = await onboard({
      answers: {
        ChangeConfiguration: new OcppError(
          'GenericError',
          'ChangeConfiguration was not answered within 30000 ms',
          {}
        ),
      },
    })
    expect(report.outcome).toBe('onboarded')
    const statuses = commandRepo
      .listOnboardingRun(opened.db, report.runId)
      .filter(c => c.action === 'ChangeConfiguration')
      .map(c => c.status)
    expect(statuses).toEqual(['TimedOut', 'TimedOut', 'TimedOut', 'TimedOut'])
  })
})

describe('a key that needs a reboot', () => {
  const rebooting: ChargerBehaviour = {
    answers: { ChangeConfiguration: { status: 'RebootRequired' } },
  }

  it('resets the charger', async () => {
    await onboard(rebooting)
    expect(sent.filter(s => s.action === 'Reset')).toHaveLength(1)
    expect(sent.find(s => s.action === 'Reset')?.payload).toEqual({ type: 'Soft' })
  })

  it('resets once, however many keys asked for it', async () => {
    await onboard(rebooting)
    expect(sent.filter(s => s.action === 'Reset')).toHaveLength(1)
  })

  it('writes the whole batch before resetting', async () => {
    // Resetting after the first key would mean a reboot per key.
    await onboard(rebooting)
    const lastChange = actions().lastIndexOf('ChangeConfiguration')
    expect(lastChange).toBeLessThan(actions().indexOf('Reset'))
    expect(actions().filter(a => a === 'ChangeConfiguration')).toHaveLength(4)
  })

  it('counts a RebootRequired key as written, because it was accepted', async () => {
    const report = await onboard(rebooting)
    expect(report.written).toHaveLength(4)
    expect(report.refused).toEqual([])
  })

  it('ends the run there, leaving the charger Pending', async () => {
    const report = await onboard(rebooting)
    expect(report.outcome).toBe('rebooting')
    expect(charger()).toMatchObject({
      registrationStatus: 'Pending',
      needsOnboarding: true,
      onboardedAt: null,
    })
  })

  it('does not re-sync connectors, because the charger is going away', async () => {
    await onboard(rebooting)
    expect(sent.filter(s => s.action === 'TriggerMessage')).toHaveLength(0)
  })

  it('starts again from the beginning on the next run', async () => {
    // Re-running needs no persisted progress, because every step is
    // idempotent: reading configuration again costs one call, and a value the
    // charger already holds is skipped by the plan.
    await onboard(rebooting)
    sent = []
    const second = await onboard()
    expect(actions()[0]).toBe('GetConfiguration')
    expect(second.outcome).toBe('onboarded')
    expect(charger()?.registrationStatus).toBe('Accepted')
  })

  it('writes nothing the second time when the reboot applied the values', async () => {
    await onboard(rebooting)
    sent = []
    // The charger now reports exactly what we asked for.
    await onboard({
      keys: desiredConfig(300).map(k => ({ key: k.key, value: k.value, readonly: false })),
    })
    expect(sent.filter(s => s.action === 'ChangeConfiguration')).toHaveLength(0)
  })
})

describe('a charger that drops mid-run', () => {
  /** What presence does when the socket closes. */
  const goesOffline = () => {
    chargerRepo.updateCharger(opened.db, chargerId, { connectionStatus: 'Offline' })
  }

  it('is not told it was accepted', async () => {
    // Accepted is a promise the charger may stop asking. Making it to a
    // charger that never heard the configuration would leave it running
    // unconfigured until a person noticed.
    const report = await onboard({
      answers: {
        get TriggerMessage () {
          goesOffline()
          return { status: 'Accepted' }
        },
      },
    })
    expect(report.outcome).toBe('disconnected')
    expect(charger()).toMatchObject({
      registrationStatus: 'Pending',
      needsOnboarding: false,
      onboardedAt: null,
    })
  })

  it('still records what it managed to do', async () => {
    const report = await onboard({
      answers: {
        get ChangeConfiguration () {
          goesOffline()
          return { status: 'Accepted' }
        },
      },
    })
    expect(report.written).toHaveLength(4)
    expect(report.configRead).toBe(true)
    expect(commandRepo.listOnboardingRun(opened.db, report.runId).length).toBe(sent.length)
  })

  it('onboards when it is still there at the end', async () => {
    // The guard reads the charger's state, not the calls' outcomes: a charger
    // that refused everything but stayed online is onboarded.
    const report = await onboard({
      answers: { ChangeConfiguration: { status: 'Rejected' } },
    })
    expect(report.outcome).toBe('onboarded')
  })
})

describe('a charger that is not there', () => {
  it('reports that, and calls nothing', async () => {
    const run = createCommandRunner({
      db: opened.db,
      chargerId: 999,
      ask: chargerLike(),
      now: () => NOW,
    })
    const report = await runOnboarding({ db: opened.db, now: () => NOW }, 999, run)
    expect(report.outcome).toBe('no-such-charger')
    expect(sent).toEqual([])
  })
})
