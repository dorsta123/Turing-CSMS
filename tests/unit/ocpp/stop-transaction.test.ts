import { describe, expect, it, vi } from 'vitest'

import { dispatchFrame } from '../../../apps/server/src/ocpp/dispatch.js'
import {
  type CallFrame,
  type CallResultFrame,
  MessageType,
} from '../../../apps/server/src/ocpp/frames.js'
import {
  type CompletedStop,
  type OrphanedStop,
  type OrphanedStopOutcome,
  type StopTransactionPort,
  stopTransactionHandler,
} from '../../../apps/server/src/ocpp/handler-stop-transaction.js'
import type { HandlerContext, HandlerTable } from '../../../apps/server/src/ocpp/handlers.js'

/** Our clock when the frame landed. Deliberately unlike the charger's own. */
const RECEIVED_AT = new Date('2026-12-24T12:00:00.000Z')

/** The charger's clock, hours earlier: this frame was buffered while offline. */
const CHARGER_SAID = '2026-12-24T08:30:00.000Z'

const context = {
  identity: 'CS-1',
  connection: { identity: 'CS-1' },
  receivedAt: RECEIVED_AT,
} as unknown as HandlerContext

const answer = async (
  payload: Record<string, unknown>,
  handlers: HandlerTable
): Promise<Record<string, unknown>> => {
  const frame: CallFrame = {
    type: MessageType.Call,
    id: 'm1',
    action: 'StopTransaction',
    payload,
  }
  const reply = await dispatchFrame(frame, handlers, context)
  expect(reply?.type, `expected StopTransaction to be answered, got ${JSON.stringify(reply)}`).toBe(
    MessageType.CallResult
  )
  return (reply as CallResultFrame).payload
}

/** A port that knows of no transactions at all, as after a restart. */
const forgetfulPort = (): {
  port: StopTransactionPort
  orphaned: ReturnType<typeof vi.fn>
} => {
  const orphaned = vi.fn<(input: OrphanedStop) => OrphanedStopOutcome>(() => 'OrphanCreated')
  return {
    orphaned,
    port: {
      findActive: () => null,
      recordOrphanedStop: orphaned,
    },
  }
}

const handlersWith = (port: StopTransactionPort): HandlerTable =>
  new Map([['StopTransaction', stopTransactionHandler({ transactions: port })]])

const STOP = {
  transactionId: 412,
  meterStop: 51_200,
  timestamp: CHARGER_SAID,
  reason: 'PowerLoss',
  idTag: 'TAG-A',
}

describe('a StopTransaction for a transaction we never issued', () => {
  it('is acknowledged, not refused', async () => {
    const { port } = forgetfulPort()
    await expect(answer(STOP, handlersWith(port))).resolves.toEqual({})
  })

  it('is recorded as orphaned, with what the charger told us', async () => {
    const { port, orphaned } = forgetfulPort()
    await answer(STOP, handlersWith(port))

    expect(orphaned).toHaveBeenCalledTimes(1)
    expect(orphaned.mock.calls[0]?.[0]).toMatchObject({
      identity: 'CS-1',
      ocppTransactionId: 412,
      meterStop: 51_200,
      stopReason: 'PowerLoss',
      idTag: 'TAG-A',
    })
  })

  it('keeps the charger\u2019s event time and our receipt time apart', async () => {
    const { port, orphaned } = forgetfulPort()
    await answer(STOP, handlersWith(port))

    const recorded = orphaned.mock.calls[0]?.[0] as OrphanedStop
    expect(recorded.stoppedAt.toISOString()).toBe(CHARGER_SAID)
    expect(recorded.receivedAt).toBe(RECEIVED_AT)
  })

  it('records no energy rather than guessing one', async () => {
    const { port, orphaned } = forgetfulPort()
    await answer(STOP, handlersWith(port))

    const recorded = orphaned.mock.calls[0]?.[0] as OrphanedStop
    expect(recorded).not.toHaveProperty('energyWh')
    expect(recorded).not.toHaveProperty('meterStart')
  })
})

/** A port that knows the transaction, and remembers how it was closed. */
const knowingPort = (
  meterStart: number | null
): { port: StopTransactionPort; completed: ReturnType<typeof vi.fn> } => {
  const completed = vi.fn<(input: CompletedStop) => void>()
  return {
    completed,
    port: {
      findActive: () => ({ ocppTransactionId: 412, meterStart }),
      recordOrphanedStop: vi.fn(() => 'OrphanCreated'),
      completeTransaction: completed,
    },
  }
}

describe('a StopTransaction for a transaction we did issue', () => {
  it('completes it with what the charger reported', async () => {
    const { port, completed } = knowingPort(1_200)
    await answer(STOP, handlersWith(port))

    expect(completed).toHaveBeenCalledTimes(1)
    const recorded = completed.mock.calls[0]?.[0] as CompletedStop
    expect(recorded).toMatchObject({
      ocppTransactionId: 412,
      meterStop: 51_200,
      stopReason: 'PowerLoss',
    })
    expect(recorded.stoppedAt.toISOString()).toBe(CHARGER_SAID)
    expect(recorded.receivedAt).toBe(RECEIVED_AT)
  })

  it('derives the energy from the two meter readings', async () => {
    const { port, completed } = knowingPort(1_200)
    await answer(STOP, handlersWith(port))

    // 51200 - 1200. A worked figure, not a recomputation of the expression.
    expect((completed.mock.calls[0]?.[0] as CompletedStop).energyWh).toBe(50_000)
  })

  it('leaves energy unknown when the start reading is unknown', async () => {
    const { port, completed } = knowingPort(null)
    await answer(STOP, handlersWith(port))

    expect((completed.mock.calls[0]?.[0] as CompletedStop).energyWh).toBeNull()
  })
})

describe('a remote stop the charger has now actually carried out', () => {
  const portWithFulfilment = (): {
    port: StopTransactionPort
    fulfilled: ReturnType<typeof vi.fn>
  } => {
    const fulfilled = vi.fn<(ocppTransactionId: number) => void>()
    return {
      fulfilled,
      port: {
        findActive: () => ({ ocppTransactionId: 412, meterStart: 1_200 }),
        recordOrphanedStop: vi.fn(() => 'OrphanCreated'),
        completeTransaction: vi.fn(),
        markRemoteStopFulfilled: fulfilled,
      },
    }
  }

  it('is marked fulfilled only when the transaction really ends', async () => {
    const { port, fulfilled } = portWithFulfilment()
    await answer(STOP, handlersWith(port))

    expect(fulfilled).toHaveBeenCalledWith(412)
  })

  it('is not marked fulfilled by a stop we never issued the transaction for', async () => {
    const fulfilled = vi.fn<(ocppTransactionId: number) => void>()
    const port: StopTransactionPort = {
      findActive: () => null,
      recordOrphanedStop: vi.fn(() => 'OrphanCreated'),
      completeTransaction: vi.fn(),
      markRemoteStopFulfilled: fulfilled,
    }
    await answer(STOP, handlersWith(port))

    // An orphan is a session we never knew had begun, so no command of ours can
    // have asked for its end. Marking one fulfilled would credit a command for
    // something it did not cause.
    expect(fulfilled).not.toHaveBeenCalled()
  })
})

describe('crediting a remote stop for a session we had lost track of', () => {
  it('credits the command when the orphaned stop was actually recorded', async () => {
    const fulfilled = vi.fn<(ocppTransactionId: number) => void>()
    const handlers = handlersWith({
      findActive: () => null,
      recordOrphanedStop: () => 'StopAbsorbed',
      completeTransaction: () => {
        throw new Error('an orphaned stop must not be completed')
      },
      markRemoteStopFulfilled: fulfilled,
    })

    await answer(
      { transactionId: 2, meterStop: 4_196, timestamp: CHARGER_SAID, reason: 'Remote' },
      handlers
    )

    expect(fulfilled).toHaveBeenCalledWith(2)
  })

  it('does not credit the command again for a replayed stop', async () => {
    const fulfilled = vi.fn<(ocppTransactionId: number) => void>()
    const handlers = handlersWith({
      findActive: () => null,
      recordOrphanedStop: () => 'AlreadyStopped',
      completeTransaction: () => {
        throw new Error('an orphaned stop must not be completed')
      },
      markRemoteStopFulfilled: fulfilled,
    })

    await answer(
      { transactionId: 2, meterStop: 4_196, timestamp: CHARGER_SAID, reason: 'Remote' },
      handlers
    )

    expect(fulfilled).not.toHaveBeenCalled()
  })
})
