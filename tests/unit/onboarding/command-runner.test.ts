import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { chargerRepo, commandRepo } from '../../../apps/server/src/db/repo/index.js'
import { OcppError } from '../../../apps/server/src/ocpp/errors.js'
import type { Caller } from '../../../apps/server/src/ocpp/outbound.js'
import {
  type CommandRunner,
  createCommandRunner,
} from '../../../apps/server/src/onboarding/command-runner.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase
let chargerId: number
let asked: { action: string, payload: Record<string, unknown> }[]

beforeEach(() => {
  opened = freshDb()
  chargerId = seedCharger(opened).id
  asked = []
})

afterEach(() => {
  opened.close()
})

const runnerFor = (ask: Caller, now?: () => Date): CommandRunner =>
  createCommandRunner({ db: opened.db, chargerId, ask, now })

/** A charger that answers whatever it is told to. */
const answering = (reply: Record<string, unknown> | ((action: string) => unknown)): Caller =>
  async (action, payload = {}) => {
    asked.push({ action, payload })
    const value = typeof reply === 'function' ? reply(action) : reply
    if (value instanceof Error) throw value
    return await Promise.resolve(value as Record<string, unknown>)
  }

describe('queueing a call', () => {
  it('records it and reports its id at once, even behind a call still waiting', async () => {
    let release: (() => void) | undefined
    const run = runnerFor(async action => {
      asked.push({ action, payload: {} })
      if (action === 'Reset') await new Promise<void>(resolve => { release = resolve })
      return { status: 'Accepted' }
    })

    const first = run('Reset', { type: 'Soft' })
    let queuedId: number | undefined
    const second = run('ClearCache', {}, { onQueued: id => { queuedId = id } })

    // Synchronously, before anything was awaited: the id exists while the
    // call is still stuck behind the first one, and so does its row.
    expect(queuedId).toBeTypeOf('number')
    expect(commandRepo.findCommand(opened.db, queuedId as number)?.status).toBe('Pending')

    // Once everything runnable has run, the first call is out and the second
    // is still waiting its turn.
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(asked.map(a => a.action)).toEqual(['Reset'])

    release?.()
    expect((await second).commandId).toBe(queuedId)
    await first
  })
})

describe('sending a call', () => {
  it('passes the action and payload through', async () => {
    const run = runnerFor(answering({ status: 'Accepted' }))
    await run('Reset', { type: 'Soft' })
    expect(asked).toEqual([{ action: 'Reset', payload: { type: 'Soft' } }])
  })

  it('defaults to an empty payload', async () => {
    const run = runnerFor(answering({}))
    await run('GetConfiguration')
    expect(asked[0]?.payload).toEqual({})
  })

  it('reads Accepted from the charger\'s status', async () => {
    const run = runnerFor(answering({ status: 'Accepted' }))
    expect(await run('Reset', { type: 'Soft' })).toMatchObject({ status: 'Accepted' })
  })

  it('reads Rejected from the charger\'s status', async () => {
    // Rejected means the charger understood and declined, which is not the
    // same as a call that failed.
    const run = runnerFor(answering({ status: 'Rejected' }))
    expect(await run('Reset', { type: 'Soft' })).toMatchObject({ status: 'Rejected' })
  })

  it('counts a response with no status as Accepted', async () => {
    // GetConfiguration has no status field; answering is all it does.
    const run = runnerFor(answering({ configurationKey: [] }))
    expect(await run('GetConfiguration')).toMatchObject({ status: 'Accepted' })
  })

  it('hands back the charger\'s whole payload', async () => {
    const payload = { configurationKey: [{ key: 'A', value: '1', readonly: false }] }
    const run = runnerFor(answering(payload))
    expect((await run('GetConfiguration')).payload).toEqual(payload)
  })
})

describe('recording the call', () => {
  it('opens a row before the charger answers', async () => {
    // A charger that never answers must still leave evidence that we asked.
    let seen: string | undefined
    const run = runnerFor(async action => {
      seen = commandRepo.listCommands(opened.db, chargerId)[0]?.status
      return await Promise.resolve({ status: 'Accepted', action })
    })
    await run('Reset', { type: 'Soft' })
    expect(seen).toBe('Pending')
  })

  it('resolves the row with what came back', async () => {
    const run = runnerFor(answering({ status: 'Accepted' }))
    const { commandId } = await run('Reset', { type: 'Soft' })
    expect(commandRepo.findCommand(opened.db, commandId)).toMatchObject({
      action: 'Reset',
      status: 'Accepted',
      requestPayload: '{"type":"Soft"}',
      responsePayload: '{"status":"Accepted"}',
    })
  })

  it('records how long the charger took', async () => {
    let tick = 1_000_000
    const run = runnerFor(answering({ status: 'Accepted' }), () => {
      tick += 250
      return new Date(tick)
    })
    const { commandId } = await run('Reset', { type: 'Soft' })
    expect(commandRepo.findCommand(opened.db, commandId)?.durationMs).toBe(250)
  })

  it('stamps the row as resolved', async () => {
    const run = runnerFor(answering({ status: 'Accepted' }))
    const { commandId } = await run('Reset')
    expect(commandRepo.findCommand(opened.db, commandId)?.resolvedAt).not.toBeNull()
  })

  it('tags the row with its onboarding run', async () => {
    const run = runnerFor(answering({ status: 'Accepted' }))
    await run('Reset', {}, { onboardingRunId: 'run-7' })
    await run('Heartbeat')
    expect(commandRepo.listOnboardingRun(opened.db, 'run-7').map(c => c.action)).toEqual(['Reset'])
  })
})

describe('a call that fails', () => {
  it('never throws, because the sequence has to carry on', async () => {
    const run = runnerFor(answering(new OcppError('NotSupported', 'nope', {})))
    await expect(run('TriggerMessage')).resolves.toMatchObject({ status: 'Error' })
  })

  it('records the charger\'s own error code', async () => {
    const run = runnerFor(answering(new OcppError('NotSupported', 'cannot do that', {})))
    const { commandId } = await run('TriggerMessage')
    expect(commandRepo.findCommand(opened.db, commandId)).toMatchObject({
      status: 'Error',
      errorCode: 'NotSupported',
      errorDescription: 'cannot do that',
      responsePayload: null,
    })
  })

  it('is TimedOut rather than Error when nothing came back', async () => {
    // The two are worth telling apart: a refusal is the charger talking, a
    // timeout is the charger silent.
    const run = runnerFor(
      answering(new OcppError('GenericError', 'Reset was not answered within 30000 ms', {}))
    )
    expect(await run('Reset')).toMatchObject({ status: 'TimedOut' })
  })

  it('is Error for a GenericError that is not a timeout', async () => {
    const run = runnerFor(answering(new OcppError('GenericError', 'CS-1 is not connected', {})))
    expect(await run('Reset')).toMatchObject({ status: 'Error' })
  })

  it('survives a thrown value that is not an OcppError', async () => {
    const run = runnerFor(answering(new Error('something else broke')))
    expect(await run('Reset')).toMatchObject({
      status: 'Error',
      errorCode: 'InternalError',
      errorDescription: 'something else broke',
    })
  })

  it('survives a thrown value that is not an Error at all', async () => {
    const run = runnerFor(async () => {
      await Promise.resolve()
      throw 'a bare string'
    })
    expect(await run('Reset')).toMatchObject({ status: 'Error' })
  })
})

describe('one call at a time', () => {
  it('does not overlap two calls', async () => {
    // Some chargers mishandle concurrent in-flight calls, and a CSMS that
    // overlaps its requests cannot tell that apart from a broken charger.
    let inFlight = 0
    let maxInFlight = 0
    const run = runnerFor(async action => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise(resolve => setTimeout(resolve, 20))
      inFlight -= 1
      return { status: 'Accepted', action }
    })

    await Promise.all([run('A'), run('B'), run('C'), run('D')])
    expect(maxInFlight).toBe(1)
  })

  it('keeps them in the order they were queued', async () => {
    const run = runnerFor(async action => {
      await new Promise(resolve => setTimeout(resolve, action === 'Slow' ? 40 : 1))
      asked.push({ action, payload: {} })
      return { status: 'Accepted' }
    })
    await Promise.all([run('Slow'), run('Fast'), run('Last')])
    expect(asked.map(a => a.action)).toEqual(['Slow', 'Fast', 'Last'])
  })

  it('carries on after one of them fails', async () => {
    const run = runnerFor(async action => {
      if (action === 'Bad') throw new OcppError('InternalError', 'boom', {})
      return await Promise.resolve({ status: 'Accepted' })
    })
    const [first, second, third] = await Promise.all([run('Bad'), run('Good'), run('AlsoGood')])
    expect(first?.status).toBe('Error')
    expect(second?.status).toBe('Accepted')
    expect(third?.status).toBe('Accepted')
  })

  it('records every call even when they were queued together', async () => {
    const run = runnerFor(answering({ status: 'Accepted' }))
    await Promise.all([run('A'), run('B'), run('C')])
    expect(commandRepo.listCommands(opened.db, chargerId)).toHaveLength(3)
  })
})

describe('when our own bookkeeping fails', () => {
  // Everything a charger can do is reported as a result rather than thrown.
  // A failure to write the row is ours, not the charger's, and it is raised —
  // but it must not take the rest of the queue with it.
  const withNoChargerRow = (): CommandRunner => {
    const run = runnerFor(answering({ status: 'Accepted' }))
    chargerRepo.deleteCharger(opened.db, chargerId)
    return run
  }

  it('raises the failure', async () => {
    await expect(withNoChargerRow()('Reset')).rejects.toThrow(/FOREIGN KEY/i)
  })

  it('never asks the charger, because there is nothing to record against', async () => {
    const run = withNoChargerRow()
    await expect(run('Reset')).rejects.toThrow()
    expect(asked).toEqual([])
  })

  it('leaves the calls behind it still able to settle', async () => {
    // The queue chains on settlement, not on success. Chaining on success
    // alone would leave every later call waiting on a promise that already
    // failed — and it would answer with the *first* call's error, so a charger
    // that is perfectly fine looks broken for the rest of the session.
    const run = withNoChargerRow()
    await expect(run('First')).rejects.toThrow(/FOREIGN KEY/i)

    // The same id back again, so the next call has a row to record against.
    opened.sqlite
      .prepare('insert into chargers (id, identity, auth_key_hash) values (?, ?, ?)')
      .run(chargerId, 'CS-again', 'x')

    const second = await run('Second')
    expect(second.status).toBe('Accepted')
    expect(asked.map(a => a.action)).toEqual(['Second'])
  })
})
