import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import {
  appendEvent,
  DEFAULT_EVENT_PAGE,
  readEventsSince,
} from '../../../apps/server/src/db/repo/domain-events.js'
import { freshDb } from '../../helpers/db.js'

let opened: OpenDatabase

beforeEach(() => {
  opened = freshDb()
})

afterEach(() => {
  opened.close()
})

/** When the thing happened, by the charger's clock. */
const OCCURRED = new Date('2026-12-24T08:30:00.000Z')

describe('appending to the event log', () => {
  it('answers with the sequence number it assigned', () => {
    const seq = appendEvent(opened.db, {
      type: 'TransactionStarted',
      occurredAt: OCCURRED,
    })
    expect(seq).toBe(1)
  })
})

describe('reading from a cursor', () => {
  it('answers with what came after the cursor, in order', () => {
    appendEvent(opened.db, { type: 'First', occurredAt: OCCURRED })
    appendEvent(opened.db, { type: 'Second', occurredAt: OCCURRED })
    appendEvent(opened.db, { type: 'Third', occurredAt: OCCURRED })

    const page = readEventsSince(opened.db, { since: 1 })
    expect(page.map(event => event.type)).toEqual(['Second', 'Third'])
  })

  it('answers with nothing when the cursor is already at the head', () => {
    appendEvent(opened.db, { type: 'Only', occurredAt: OCCURRED })
    // Not an error: an agent that is caught up asks the same question as one
    // that is behind, and "nothing new" is the honest answer to it.
    expect(readEventsSince(opened.db, { since: 1 })).toEqual([])
  })
})

describe('the two clocks', () => {
  it('keeps the caller\u2019s event time and our own apart', () => {
    appendEvent(opened.db, { type: 'TransactionCompleted', occurredAt: OCCURRED })

    const [event] = readEventsSince(opened.db, { since: 0 })
    // What the charger said happened, to the millisecond it said it.
    expect(event?.occurredAt).toBe('2026-12-24T08:30:00.000Z')
    // And ours, which is a different thing and is not allowed to overwrite it.
    expect(event?.recordedAt).not.toBe(event?.occurredAt)
  })
})

describe('what an event carries', () => {
  it('keeps the subject it was about', () => {
    appendEvent(opened.db, {
      type: 'TransactionStarted',
      occurredAt: OCCURRED,
      chargerId: 3,
      ocppTransactionId: 412,
    })

    expect(readEventsSince(opened.db, { since: 0 })[0]).toMatchObject({
      chargerId: 3,
      ocppTransactionId: 412,
    })
  })

  it('has no subject when it was about nothing in particular', () => {
    appendEvent(opened.db, { type: 'SomethingGeneral', occurredAt: OCCURRED })
    expect(readEventsSince(opened.db, { since: 0 })[0]).toMatchObject({
      chargerId: null,
      ocppTransactionId: null,
      payload: {},
    })
  })

  it('returns the payload as an object, not as text', () => {
    appendEvent(opened.db, {
      type: 'AuthorizeRejected',
      occurredAt: OCCURRED,
      payload: { idTag: 'TAG-B', status: 'Blocked' },
    })
    expect(readEventsSince(opened.db, { since: 0 })[0]?.payload).toEqual({
      idTag: 'TAG-B',
      status: 'Blocked',
    })
  })

  it('survives a payload that is not readable JSON', () => {
    // A hand-edited row should cost its own detail, not the whole page.
    opened.sqlite
      .prepare("insert into domain_events (type, occurred_at, payload) values (?, ?, ?)")
      .run('Mangled', '2026-12-24T08:30:00.000Z', 'not json at all')
    expect(readEventsSince(opened.db, { since: 0 })[0]?.payload).toBeNull()
  })
})

describe('the size of a page', () => {
  const appendMany = (count: number): void => {
    for (let n = 0; n < count; n += 1) {
      appendEvent(opened.db, { type: `Event${n}`, occurredAt: OCCURRED })
    }
  }

  it('gives a hundred by default, because nobody wants the whole log', () => {
    appendMany(DEFAULT_EVENT_PAGE + 5)
    expect(readEventsSince(opened.db, { since: 0 })).toHaveLength(DEFAULT_EVENT_PAGE)
  })

  it('honours a smaller limit', () => {
    appendMany(10)
    expect(readEventsSince(opened.db, { since: 0, limit: 3 })).toHaveLength(3)
  })

  it('refuses to be talked into an unbounded page', () => {
    appendMany(5)
    expect(readEventsSince(opened.db, { since: 0, limit: 10_000 })).toHaveLength(5)
  })
})
