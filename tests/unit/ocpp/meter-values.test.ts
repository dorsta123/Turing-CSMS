import { describe, expect, it, vi } from 'vitest'

import { dispatchFrame } from '../../../apps/server/src/ocpp/dispatch.js'
import {
  type CallFrame,
  type CallResultFrame,
  MessageType,
} from '../../../apps/server/src/ocpp/frames.js'
import {
  DEFAULT_MEASURAND,
  type MeterValuesPort,
  type SampledReading,
  meterValuesHandler,
} from '../../../apps/server/src/ocpp/handler-meter-values.js'
import type { HandlerContext, HandlerTable } from '../../../apps/server/src/ocpp/handlers.js'

/** Our clock when the frame landed. Deliberately unlike the charger's own. */
const RECEIVED_AT = new Date('2026-12-24T12:00:00.000Z')

/** The charger's clock, hours earlier: these readings were buffered offline. */
const SAMPLED_AT = '2026-12-24T08:30:00.000Z'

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
    action: 'MeterValues',
    payload,
  }
  const reply = await dispatchFrame(frame, handlers, context)
  expect(reply?.type, `expected MeterValues to be answered, got ${JSON.stringify(reply)}`).toBe(
    MessageType.CallResult
  )
  return (reply as CallResultFrame).payload
}

const recordingPort = (): {
  port: MeterValuesPort
  record: ReturnType<typeof vi.fn>
} => {
  const record = vi.fn<(readings: readonly SampledReading[]) => void>()
  return { record, port: { recordReadings: record } }
}

const handlersWith = (port: MeterValuesPort): HandlerTable =>
  new Map([['MeterValues', meterValuesHandler({ meter: port })]])

/** Two timestamps, three values between them, as a real charger batches them. */
const BATCH = {
  connectorId: 1,
  transactionId: 412,
  meterValue: [
    {
      timestamp: SAMPLED_AT,
      sampledValue: [
        { value: '51200', measurand: 'Energy.Active.Import.Register', unit: 'Wh' },
        { value: '7360.5', measurand: 'Power.Active.Import', unit: 'W' },
      ],
    },
    {
      timestamp: '2026-12-24T08:31:00.000Z',
      sampledValue: [{ value: '51300', measurand: 'Energy.Active.Import.Register', unit: 'Wh' }],
    },
  ],
}

describe('MeterValues', () => {
  it('is acknowledged with the empty answer MeterValues.conf allows', async () => {
    const { port } = recordingPort()
    await expect(answer(BATCH, handlersWith(port))).resolves.toEqual({})
  })

  it('records one reading per sampled value, across every timestamp', async () => {
    const { port, record } = recordingPort()
    await answer(BATCH, handlersWith(port))

    expect(record).toHaveBeenCalledTimes(1)
    const readings = record.mock.calls[0]?.[0] as readonly SampledReading[]
    expect(readings).toHaveLength(3)
    expect(readings.map(reading => reading.value)).toEqual([51_200, 7360.5, 51_300])
  })
})

describe('what a reading keeps', () => {
  it('keeps the charger\u2019s sample time and our receipt time apart', async () => {
    const { port, record } = recordingPort()
    await answer(BATCH, handlersWith(port))

    const readings = record.mock.calls[0]?.[0] as readonly SampledReading[]
    expect(readings[0]?.sampledAt.toISOString()).toBe(SAMPLED_AT)
    expect(readings[0]?.receivedAt).toBe(RECEIVED_AT)
    // The second batch carries its own sample time, not the first one's.
    expect(readings[2]?.sampledAt.toISOString()).toBe('2026-12-24T08:31:00.000Z')
  })

  it('defaults the measurand to the energy register, as OCPP does', async () => {
    const { port, record } = recordingPort()
    await answer(
      { connectorId: 1, meterValue: [{ timestamp: SAMPLED_AT, sampledValue: [{ value: '900' }] }] },
      handlersWith(port)
    )

    const readings = record.mock.calls[0]?.[0] as readonly SampledReading[]
    expect(readings[0]?.measurand).toBe(DEFAULT_MEASURAND)
  })

  it('preserves phase, unit, context and location rather than flattening them away', async () => {
    const { port, record } = recordingPort()
    await answer(
      {
        connectorId: 2,
        meterValue: [
          {
            timestamp: SAMPLED_AT,
            sampledValue: [
              {
                value: '231.4',
                measurand: 'Voltage',
                phase: 'L2-N',
                unit: 'V',
                context: 'Sample.Periodic',
                location: 'Outlet',
              },
            ],
          },
        ],
      },
      handlersWith(port)
    )

    expect((record.mock.calls[0]?.[0] as readonly SampledReading[])[0]).toMatchObject({
      connectorId: 2,
      measurand: 'Voltage',
      phase: 'L2-N',
      unit: 'V',
      context: 'Sample.Periodic',
      location: 'Outlet',
      value: 231.4,
    })
  })

  it('attributes readings to no transaction when the charger names none', async () => {
    const { port, record } = recordingPort()
    await answer(
      { connectorId: 1, meterValue: [{ timestamp: SAMPLED_AT, sampledValue: [{ value: '5' }] }] },
      handlersWith(port)
    )

    const readings = record.mock.calls[0]?.[0] as readonly SampledReading[]
    expect(readings[0]?.ocppTransactionId).toBeNull()
  })
})

describe('a value that is not a number', () => {
  const SIGNED = {
    connectorId: 1,
    meterValue: [
      {
        timestamp: SAMPLED_AT,
        sampledValue: [
          { value: 'MIIBIjANBgkqh', measurand: 'Energy.Active.Import.Register', format: 'SignedData' },
          { value: '51200', measurand: 'Energy.Active.Import.Register' },
        ],
      },
    ],
  }

  it('is dropped rather than stored as zero', async () => {
    const { port, record } = recordingPort()
    await answer(SIGNED, handlersWith(port))

    const readings = record.mock.calls[0]?.[0] as readonly SampledReading[]
    expect(readings).toHaveLength(1)
    expect(readings[0]?.value).toBe(51_200)
  })

  it('does not take the rest of the batch down with it', async () => {
    const { port } = recordingPort()
    await expect(answer(SIGNED, handlersWith(port))).resolves.toEqual({})
  })

  it('is reported, so a silent drop is still visible', async () => {
    const { port } = recordingPort()
    const unstorable = vi.fn()
    const handlers: HandlerTable = new Map([
      ['MeterValues', meterValuesHandler({ meter: port, onUnstorable: unstorable })],
    ])
    await answer(SIGNED, handlers)

    expect(unstorable).toHaveBeenCalledTimes(1)
    expect(unstorable.mock.calls[0]?.[0]).toMatchObject({
      identity: 'CS-1',
      rawValue: 'MIIBIjANBgkqh',
      format: 'SignedData',
    })
  })
})

/**
 * A reading quoting a transaction id is evidence that charge is real.
 *
 * It is the slower of the two proofs — a sample arrives at the charger's own
 * interval, 60s on these stations, where a `Charging` StatusNotification is an
 * event — but it is the one that cannot be missed: a charge point that reports
 * no connector status still samples its meter.
 */
describe('a reading that proves a charge is under way', () => {
  it('confirms the transaction it names', async () => {
    const { port } = recordingPort()
    const confirm = vi.fn<(ocppTransactionId: number) => void>()

    await answer(BATCH, new Map([
      ['MeterValues', meterValuesHandler({ meter: port, onChargeProven: confirm })],
    ]))

    expect(confirm).toHaveBeenCalledWith(412)
  })

  /**
   * §6.4 allows MeterValues outside a transaction — a clock reading on an idle
   * connector. There is no session for it to prove.
   */
  it('confirms nothing when the reading names no transaction', async () => {
    const { port } = recordingPort()
    const confirm = vi.fn<(ocppTransactionId: number) => void>()
    const { transactionId: _omitted, ...noTransaction } = BATCH

    await answer(noTransaction, new Map([
      ['MeterValues', meterValuesHandler({ meter: port, onChargeProven: confirm })],
    ]))

    expect(confirm).not.toHaveBeenCalled()
  })
})
