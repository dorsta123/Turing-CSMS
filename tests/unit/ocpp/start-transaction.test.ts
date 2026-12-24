import { describe, expect, it, vi } from 'vitest'

import { dispatchFrame } from '../../../apps/server/src/ocpp/dispatch.js'
import {
  type CallFrame,
  type CallResultFrame,
  MessageType,
} from '../../../apps/server/src/ocpp/frames.js'
import {
  type StartTransactionPort,
  type StartedTransaction,
  startTransactionHandler,
} from '../../../apps/server/src/ocpp/handler-start-transaction.js'
import type { HandlerContext, HandlerTable } from '../../../apps/server/src/ocpp/handlers.js'

const RECEIVED_AT = new Date('2026-12-24T12:00:00.000Z')
/** Hours earlier than our clock: this frame waited while the charger was offline. */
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
    action: 'StartTransaction',
    payload,
  }
  const reply = await dispatchFrame(frame, handlers, context)
  expect(reply?.type, `expected StartTransaction to be answered, got ${JSON.stringify(reply)}`).toBe(
    MessageType.CallResult
  )
  return (reply as CallResultFrame).payload
}

interface Harness {
  readonly port: StartTransactionPort
  readonly started: ReturnType<typeof vi.fn>
  readonly orphaned: ReturnType<typeof vi.fn>
}

const harness = (options: { liveOnConnector?: number; tagStatus?: string } = {}): Harness => {
  const started = vi.fn<(input: StartedTransaction) => number>(() => 412)
  const orphaned = vi.fn<(ocppTransactionId: number) => void>()
  return {
    started,
    orphaned,
    port: {
      authorize: () => options.tagStatus ?? 'Accepted',
      findActiveOnConnector: () =>
        options.liveOnConnector == null ? null : { ocppTransactionId: options.liveOnConnector },
      closeSuperseded: orphaned,
      startTransaction: started,
    },
  }
}

const handlersWith = (port: StartTransactionPort): HandlerTable =>
  new Map([['StartTransaction', startTransactionHandler({ transactions: port })]])

const START = {
  connectorId: 1,
  idTag: 'TAG-A',
  meterStart: 1_200,
  timestamp: CHARGER_SAID,
}

describe('a charger starting a transaction', () => {
  it('is given the transaction id we allocated', async () => {
    const { port } = harness()
    await expect(answer(START, handlersWith(port))).resolves.toEqual({
      transactionId: 412,
      idTagInfo: { status: 'Accepted' },
    })
  })

  it('records the charger\u2019s event time apart from our receipt time', async () => {
    const { port, started } = harness()
    await answer(START, handlersWith(port))

    const recorded = started.mock.calls[0]?.[0] as StartedTransaction
    expect(recorded.startedAt.toISOString()).toBe(CHARGER_SAID)
    expect(recorded.receivedAt).toBe(RECEIVED_AT)
    expect(recorded).toMatchObject({ identity: 'CS-1', connectorId: 1, meterStart: 1_200 })
  })

  it('still allocates an id for a tag we refuse, because the charger decides', async () => {
    const { port } = harness({ tagStatus: 'Blocked' })
    await expect(answer(START, handlersWith(port))).resolves.toEqual({
      transactionId: 412,
      idTagInfo: { status: 'Blocked' },
    })
  })
})

describe('a second transaction on a connector that already has one', () => {
  it('closes the one we thought was live, before opening the new one', async () => {
    const { port, orphaned, started } = harness({ liveOnConnector: 99 })
    await answer(START, handlersWith(port))

    expect(orphaned).toHaveBeenCalledWith(99)
    expect(started).toHaveBeenCalledTimes(1)
    expect(orphaned.mock.invocationCallOrder[0]).toBeLessThan(
      started.mock.invocationCallOrder[0] as number
    )
  })
})

describe('a remote start the charger has now actually acted on', () => {
  it('credits the command that asked for it, naming the connector', async () => {
    const fulfilled = vi.fn<(identity: string, connectorId: number) => void>()
    const { port } = harness()
    const withFulfilment: StartTransactionPort = { ...port, markRemoteStartFulfilled: fulfilled }

    await answer(START, handlersWith(withFulfilment))

    expect(fulfilled).toHaveBeenCalledWith('CS-1', 1)
  })

  it('works without anything listening, because most starts are nobody\u2019s command', async () => {
    const { port } = harness()
    await expect(answer(START, handlersWith(port))).resolves.toMatchObject({ transactionId: 412 })
  })
})
