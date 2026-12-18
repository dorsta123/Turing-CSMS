import type { ChargerRecord } from '@turing/shared'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { chargerRepo, configKeyRepo } from '../../../apps/server/src/db/repo/index.js'
import type { Caller } from '../../../apps/server/src/ocpp/outbound.js'
import {
  type CommandRunner,
  createCommandRunner,
} from '../../../apps/server/src/onboarding/command-runner.js'
import { apiFor } from '../../helpers/api.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase
let chargerId: number
let asked: { action: string, payload: Record<string, unknown> }[]
let announced: ChargerRecord[]

beforeEach(() => {
  opened = freshDb()
  chargerId = seedCharger(opened, { identity: 'CS-1' }).id
  chargerRepo.updateCharger(opened.db, chargerId, { heartbeatIntervalS: 30 })
  asked = []
  announced = []
})

afterEach(() => {
  opened.close()
})

/** A charger that answers each call with whatever `reply` says, held until released. */
const chargerAnswering = (reply: (action: string) => Record<string, unknown>) => {
  const held: (() => void)[] = []
  const ask: Caller = async (action, payload = {}) => {
    asked.push({ action, payload })
    await new Promise<void>(release => held.push(release))
    return reply(action)
  }
  return {
    ask,
    /** Let every held call answer, and the work after it settle. */
    answerAll: async () => {
      while (held.length > 0) held.shift()?.()
      await new Promise(resolve => setTimeout(resolve, 0))
    },
  }
}

const connectedApi = async (ask: Caller): Promise<FastifyInstance> => {
  const run: CommandRunner = createCommandRunner({ db: opened.db, chargerId, ask })
  return await apiFor(opened, {
    commandRunnerFor: id => (id === chargerId ? run : undefined),
    announceCharger: charger => announced.push(charger),
  })
}

const send = async (app: FastifyInstance, body: unknown, identity = 'CS-1') =>
  await app.inject({ method: 'POST', url: `/api/chargers/${identity}/commands`, payload: body as object })

const getHeartbeat = { action: 'GetConfiguration', payload: { key: ['HeartbeatInterval'] } }
const change = (key: string, value: string) => ({
  action: 'ChangeConfiguration',
  payload: { key, value },
})
const setHeartbeat = (value: string) => change('HeartbeatInterval', value)

const heartbeatKey = () => configKeyRepo.findConfigKey(opened.db, chargerId, 'HeartbeatInterval')
const row = () => chargerRepo.findChargerById(opened.db, chargerId)

describe('sending a command', () => {
  it('answers 202 with the command id before the charger has answered', async () => {
    const charger = chargerAnswering(() => ({ configurationKey: [] }))
    const app = await connectedApi(charger.ask)

    const response = await send(app, getHeartbeat)

    expect(response.statusCode).toBe(202)
    const { commandId } = response.json()
    expect(commandId).toBeTypeOf('number')
    const pending = await app.inject({ method: 'GET', url: `/api/commands/${commandId}` })
    expect(pending.json().command.status).toBe('Pending')

    await charger.answerAll()
    await app.close()
  })

  it('sends the charger exactly what was asked', async () => {
    const charger = chargerAnswering(() => ({ status: 'Accepted' }))
    const app = await connectedApi(charger.ask)
    await send(app, setHeartbeat('60'))
    expect(asked).toEqual([
      { action: 'ChangeConfiguration', payload: { key: 'HeartbeatInterval', value: '60' } },
    ])
    await charger.answerAll()
    await app.close()
  })

  it('refuses a charger that is not connected, without recording a command', async () => {
    const app = await apiFor(opened, { commandRunnerFor: () => undefined })
    const response = await send(app, getHeartbeat)
    expect(response.statusCode).toBe(409)
    expect(response.json().error).toBe("'CS-1' is not connected")
    await app.close()
  })

  it('answers 404 for a charger that does not exist', async () => {
    const app = await connectedApi(chargerAnswering(() => ({})).ask)
    expect((await send(app, getHeartbeat, 'CS-9')).statusCode).toBe(404)
    await app.close()
  })

  it.each([
    ['an action it does not offer', { action: 'Reset', payload: { type: 'Soft' } }],
    ['no action at all', { payload: {} }],
    ['a field OCPP does not define', { action: 'GetConfiguration', payload: { keys: ['x'] } }],
    ['an empty key list', { action: 'GetConfiguration', payload: { key: [] } }],
    ['a heartbeat below ten seconds', setHeartbeat('9')],
    ['a heartbeat above a day', setHeartbeat('86401')],
    ['a heartbeat that is not a whole number', setHeartbeat('30.5')],
    ['a heartbeat that is not a number', setHeartbeat('soon')],
    ['a negative sample interval', change('MeterValueSampleInterval', '-1')],
    ['a sample interval above a day', change('MeterValueSampleInterval', '86401')],
    ['a sample interval that is not a number', change('MeterValueSampleInterval', 'often')],
    ['no measurands at all', change('MeterValuesSampledData', '')],
    ['a measurand OCPP does not define', change('MeterValuesSampledData', 'SoC,Banana')],
    ['a measurand named twice', change('MeterValuesSampledData', 'SoC,SoC')],
    ['measurands with a space after the comma', change('MeterValuesSampledData', 'SoC, Voltage')],
    ['an empty item in the list', change('MeterValuesSampledData', 'SoC,,Voltage')],
  ])('answers 400 for %s, and sends nothing', async (_, body) => {
    const app = await connectedApi(chargerAnswering(() => ({})).ask)
    expect((await send(app, body)).statusCode).toBe(400)
    expect(asked).toEqual([])
    await app.close()
  })

  it.each([
    ['a sample interval of 0, which turns sampling off', change('MeterValueSampleInterval', '0')],
    ['a sample interval of a day', change('MeterValueSampleInterval', '86400')],
    ['one measurand', change('MeterValuesSampledData', 'Energy.Active.Import.Register')],
    ['several measurands', change('MeterValuesSampledData', 'Energy.Active.Import.Register,Power.Active.Import,SoC,Voltage')],
  ])('sends %s', async (_, body) => {
    const charger = chargerAnswering(() => ({ status: 'Accepted' }))
    const app = await connectedApi(charger.ask)
    expect((await send(app, body)).statusCode).toBe(202)
    expect(asked).toEqual([{ action: 'ChangeConfiguration', payload: body.payload }])
    await charger.answerAll()
    await app.close()
  })

  it('once a meter key is accepted, holds the new value but leaves the heartbeat alone', async () => {
    const charger = chargerAnswering(() => ({ status: 'Accepted' }))
    const app = await connectedApi(charger.ask)
    await send(app, change('MeterValuesSampledData', 'SoC,Voltage'))
    await charger.answerAll()
    expect(configKeyRepo.findConfigKey(opened.db, chargerId, 'MeterValuesSampledData')?.value)
      .toBe('SoC,Voltage')
    expect(row()?.heartbeatIntervalS).toBe(30)
    expect(announced).toEqual([])
    await app.close()
  })

  it('lets any other key take any value', async () => {
    const charger = chargerAnswering(() => ({ status: 'Accepted' }))
    const app = await connectedApi(charger.ask)
    const response = await send(app, {
      action: 'ChangeConfiguration',
      payload: { key: 'MeterValueSampleInterval', value: '5' },
    })
    expect(response.statusCode).toBe(202)
    await charger.answerAll()
    await app.close()
  })
})

describe('reading the heartbeat interval', () => {
  it('stores what the charger reported', async () => {
    const charger = chargerAnswering(() => ({
      configurationKey: [{ key: 'HeartbeatInterval', value: '120', readonly: false }],
    }))
    const app = await connectedApi(charger.ask)

    await send(app, getHeartbeat)
    await charger.answerAll()

    expect(heartbeatKey()?.value).toBe('120')
    await app.close()
  })

  it('does not change what we expect of the charger', async () => {
    // A read is a report, not a decision: the interval we expect is still the
    // one we set, and the next onboarding will write it back.
    const charger = chargerAnswering(() => ({
      configurationKey: [{ key: 'HeartbeatInterval', value: '120', readonly: false }],
    }))
    const app = await connectedApi(charger.ask)
    await send(app, getHeartbeat)
    await charger.answerAll()
    expect(row()?.heartbeatIntervalS).toBe(30)
    await app.close()
  })

  it('returns the charger’s answer with the command', async () => {
    const charger = chargerAnswering(() => ({
      configurationKey: [],
      unknownKey: ['HeartbeatInterval'],
    }))
    const app = await connectedApi(charger.ask)
    const { commandId } = (await send(app, getHeartbeat)).json()
    await charger.answerAll()

    const { command } = (await app.inject({ method: 'GET', url: `/api/commands/${commandId}` })).json()
    expect(command.status).toBe('Accepted')
    expect(JSON.parse(command.responsePayload)).toEqual({
      configurationKey: [],
      unknownKey: ['HeartbeatInterval'],
    })
    await app.close()
  })
})

describe('setting the heartbeat interval', () => {
  it('once accepted, is what we expect of the charger and what we hold for it', async () => {
    const charger = chargerAnswering(() => ({ status: 'Accepted' }))
    const app = await connectedApi(charger.ask)

    await send(app, setHeartbeat('300'))
    await charger.answerAll()

    expect(row()?.heartbeatIntervalS).toBe(300)
    expect(heartbeatKey()?.value).toBe('300')
    await app.close()
  })

  it('once accepted, tells open browsers the charger changed', async () => {
    const charger = chargerAnswering(() => ({ status: 'Accepted' }))
    const app = await connectedApi(charger.ask)
    await send(app, setHeartbeat('300'))
    await charger.answerAll()
    expect(announced.map(c => c.heartbeatIntervalS)).toEqual([300])
    await app.close()
  })

  it.each(['Rejected', 'RebootRequired', 'NotSupported'])(
    'changes nothing of ours when the charger answers %s',
    async status => {
      const charger = chargerAnswering(() => ({ status }))
      const app = await connectedApi(charger.ask)
      const { commandId } = (await send(app, setHeartbeat('300'))).json()
      await charger.answerAll()

      expect(row()?.heartbeatIntervalS).toBe(30)
      expect(heartbeatKey()).toBeUndefined()
      expect(announced).toEqual([])
      // The charger's own word is kept on the command for the operator to read.
      const { command } = (await app.inject({ method: 'GET', url: `/api/commands/${commandId}` })).json()
      expect(JSON.parse(command.responsePayload)).toEqual({ status })
      await app.close()
    }
  )
})

describe('reading a command back', () => {
  it('answers 404 for a command that does not exist', async () => {
    const app = await apiFor(opened)
    expect((await app.inject({ method: 'GET', url: '/api/commands/999' })).statusCode).toBe(404)
    await app.close()
  })

  it('answers 400 for something that is not a command id', async () => {
    const app = await apiFor(opened)
    expect((await app.inject({ method: 'GET', url: '/api/commands/abc' })).statusCode).toBe(400)
    await app.close()
  })
})
