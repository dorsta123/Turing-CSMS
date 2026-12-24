import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { commandRepo } from '../../../apps/server/src/db/repo/index.js'
import type { Caller } from '../../../apps/server/src/ocpp/outbound.js'
import { createCommandRunner } from '../../../apps/server/src/onboarding/command-runner.js'
import { apiFor } from '../../helpers/api.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

import { needsApproval } from '../../../apps/server/src/commands/approval.js'

describe('which commands a human has to agree to', () => {
  it('gates a remote stop, which ends a charge somebody is taking', () => {
    expect(needsApproval('RemoteStopTransaction', { transactionId: 412 })).toBe(true)
  })

  it('does not gate reading a charger\u2019s configuration', () => {
    expect(needsApproval('GetConfiguration', { key: ['HeartbeatInterval'] })).toBe(false)
  })
})

describe('a command that reaches into a session in progress', () => {
  it('is gated whatever the action is called', () => {
    expect(needsApproval('UnlockConnector', { connectorId: 1, transactionId: 412 })).toBe(true)
  })

  it('is not gated for merely naming a connector', () => {
    expect(needsApproval('UnlockConnector', { connectorId: 1 })).toBe(false)
  })

  it('is not gated by a transactionId that is not a number', () => {
    // A string here is a malformed payload, not a session. Treating it as one
    // would let a typo queue work for a human that no charger asked for.
    expect(needsApproval('UnlockConnector', { transactionId: '412' })).toBe(false)
  })
})

describe('rejecting a proposed command', () => {
  let opened: OpenDatabase
  let chargerId: number

  beforeEach(() => {
    opened = freshDb()
    chargerId = seedCharger(opened, { identity: 'CS-1' }).id
  })

  afterEach(() => {
    opened.close()
  })

  const propose = (): number =>
    commandRepo.proposeCommand(opened.db, {
      chargerId,
      action: 'RemoteStopTransaction',
      requestPayload: { transactionId: 412 },
      ocppTransactionId: 412,
    })

  it('is waiting for a person before anyone answers it', () => {
    expect(commandRepo.findCommand(opened.db, propose())?.status).toBe('PendingApproval')
  })

  it('ends the command without ever asking the charger', async () => {
    const asked: string[] = []
    const app = await apiFor(opened, {
      commandRunnerFor: () => async action => {
        asked.push(action)
        return { status: 'Accepted', payload: {}, commandId: 0 }
      },
    })
    const id = propose()

    const reply = await app.inject({ method: 'POST', url: `/api/commands/${id}/reject` })

    expect(reply.statusCode).toBe(200)
    expect(commandRepo.findCommand(opened.db, id)?.status).toBe('Rejected')
    expect(asked).toEqual([])
  })

  it('refuses to reject a command twice', async () => {
    const app = await apiFor(opened, {})
    const id = propose()

    await app.inject({ method: 'POST', url: `/api/commands/${id}/reject` })
    const again = await app.inject({ method: 'POST', url: `/api/commands/${id}/reject` })

    expect(again.statusCode).toBe(409)
  })

  it('answers 404 for a command that does not exist', async () => {
    const app = await apiFor(opened, {})
    const reply = await app.inject({ method: 'POST', url: '/api/commands/9999/reject' })
    expect(reply.statusCode).toBe(404)
  })
})

describe('approving a proposed command', () => {
  let opened: OpenDatabase
  let chargerId: number
  let asked: string[]

  beforeEach(() => {
    opened = freshDb()
    chargerId = seedCharger(opened, { identity: 'CS-1' }).id
    asked = []
  })

  afterEach(() => {
    opened.close()
  })

  const propose = (): number =>
    commandRepo.proposeCommand(opened.db, {
      chargerId,
      action: 'RemoteStopTransaction',
      requestPayload: { transactionId: 412 },
      ocppTransactionId: 412,
    })

  const connectedApi = async () => {
    const ask: Caller = async action => {
      asked.push(action)
      return { status: 'Accepted' }
    }
    const run = createCommandRunner({ db: opened.db, chargerId, ask })
    return await apiFor(opened, { commandRunnerFor: id => (id === chargerId ? run : undefined) })
  }

  const settle = async () => {
    await new Promise(resolve => setTimeout(resolve, 0))
  }

  it('sends the command the person agreed to', async () => {
    const app = await connectedApi()
    const id = propose()

    const reply = await app.inject({ method: 'POST', url: `/api/commands/${id}/approve` })
    await settle()

    expect(reply.statusCode).toBe(200)
    expect(asked).toEqual(['RemoteStopTransaction'])
  })

  it('resolves the row that was proposed, rather than opening a second one', async () => {
    const app = await connectedApi()
    const id = propose()

    await app.inject({ method: 'POST', url: `/api/commands/${id}/approve` })
    await settle()

    // The id answered at propose time is the one a caller follows. A dispatch
    // that opened its own row would leave that id PendingApproval for ever.
    expect(commandRepo.findCommand(opened.db, id)?.status).toBe('Accepted')
    expect(commandRepo.listCommands(opened.db, chargerId)).toHaveLength(1)
  })

  it('records who agreed and when', async () => {
    const app = await connectedApi()
    const id = propose()

    await app.inject({
      method: 'POST',
      url: `/api/commands/${id}/approve`,
      payload: { approvedBy: 'sahil' },
    })
    await settle()

    const row = commandRepo.findCommand(opened.db, id)
    expect(row?.approvedBy).toBe('sahil')
    expect(row?.approvedAt).not.toBeNull()
  })

  it('refuses to approve the same command twice', async () => {
    const app = await connectedApi()
    const id = propose()

    await app.inject({ method: 'POST', url: `/api/commands/${id}/approve` })
    await settle()
    const again = await app.inject({ method: 'POST', url: `/api/commands/${id}/approve` })

    expect(again.statusCode).toBe(409)
    expect(asked).toHaveLength(1)
  })

  it('refuses to approve a command that was already refused', async () => {
    const app = await connectedApi()
    const id = propose()

    await app.inject({ method: 'POST', url: `/api/commands/${id}/reject` })
    const approve = await app.inject({ method: 'POST', url: `/api/commands/${id}/approve` })

    expect(approve.statusCode).toBe(409)
    expect(asked).toEqual([])
  })

  it('refuses to approve a command for a charger that has gone', async () => {
    const app = await apiFor(opened, { commandRunnerFor: () => undefined })
    const id = propose()

    const reply = await app.inject({ method: 'POST', url: `/api/commands/${id}/approve` })

    expect(reply.statusCode).toBe(409)
    // Still awaiting approval, not spent: the charger may come back, and the
    // person's decision should not be thrown away because of a reconnect.
    expect(commandRepo.findCommand(opened.db, id)?.status).toBe('PendingApproval')
  })
})
