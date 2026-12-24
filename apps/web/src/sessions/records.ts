/**
 * The session shapes the operator API answers with, taken from `@turing/shared`
 * rather than restated here.
 *
 * They were restated, and the copy drifted twice in one day: once on the status
 * union, where a new value rendered as a badge with no colour, and once on the
 * two charger-contact fields, where the screen compiled against a record the
 * server had stopped sending. Both were caught by the compiler only once these
 * pointed at the real thing.
 */

import type { SessionRecord, TransactionStatus } from '@turing/shared'

export type SessionStatus = TransactionStatus

export type { SessionRecord }

export interface MeterReadingRecord {
  readonly ocppTransactionId: number
  readonly sampledAt: string
  readonly energyWh: number | null
  readonly powerW: number | null
}

export interface SessionListResponse {
  readonly sessions: readonly SessionRecord[]
}

export interface SessionDetailResponse {
  readonly session: SessionRecord
  readonly readings: readonly MeterReadingRecord[]
}
