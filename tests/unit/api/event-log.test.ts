import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { appendEvent } from '../../../apps/server/src/db/repo/domain-events.js'
import { apiFor } from '../../helpers/api.js'
import { freshDb } from '../../helpers/db.js'

let opened: OpenDatabase
let app: FastifyInstance

beforeEach(async () => {
  opened = freshDb()
  app = await apiFor(opened)
})

afterEach(async () => {
  await app.close()
  opened.close()
})

const OCCURRED = new Date('2026-12-24T08:30:00.000Z')

const read = async (query = '') =>
  await app.inject({ method: 'GET', url: `/api/event-log${query}` })

const given = (...types: readonly string[]): void => {
  for (const type of types) {
    appendEvent(opened.db, { type, occurredAt: OCCURRED })
  }
}

describe('reading the event log from a cursor', () => {
  it('answers with everything when the cursor starts at nothing', async () => {
    given('First', 'Second')

    const response = await read('?since=0')
    expect(response.statusCode).toBe(200)
    expect(response.json().events.map((event: { type: string }) => event.type)).toEqual([
      'First',
      'Second',
    ])
  })

  it('tells the reader where it has got to, so it can ask again', async () => {
    given('First', 'Second')
    // The agent stores this and sends it back as `since` next time. Without it
    // every reader would have to dig the maximum out of the page itself.
    expect((await read('?since=0')).json().cursor).toBe(2)
  })
})

describe('a reader that has caught up', () => {
  it('is answered 200 with an empty page, not 404', async () => {
    given('Only')
    const response = await read('?since=1')
    expect(response.statusCode).toBe(200)
    expect(response.json().events).toEqual([])
  })

  it('is not rewound by the cursor it gets back', async () => {
    given('Only')
    // The dangerous bug: an empty page reporting cursor 0 would make the agent
    // replay the entire log on its next turn, every turn.
    expect((await read('?since=1')).json().cursor).toBe(1)
  })

  it('sees new events on the next turn, and nothing it has already seen', async () => {
    given('First', 'Second')
    const first = await read('?since=0')
    const { cursor } = first.json()

    given('Third')
    const next = await read(`?since=${cursor}`)
    expect(next.json().events.map((event: { type: string }) => event.type)).toEqual(['Third'])
    expect(next.json().cursor).toBe(3)
  })
})

describe('the shape of what it answers', () => {
  it('carries both clocks and the payload, parsed', async () => {
    appendEvent(opened.db, {
      type: 'AuthorizeRejected',
      occurredAt: OCCURRED,
      chargerId: 7,
      payload: { idTag: 'TAG-B' },
    })

    const [event] = (await read('?since=0')).json().events
    expect(event).toMatchObject({
      seq: 1,
      type: 'AuthorizeRejected',
      occurredAt: '2026-12-24T08:30:00.000Z',
      chargerId: 7,
      ocppTransactionId: null,
      payload: { idTag: 'TAG-B' },
    })
    // Ours, and distinct from the charger's: see D2.
    expect(event.recordedAt).toEqual(expect.any(String))
  })
})

describe('what it does with a cursor it cannot use', () => {
  it('starts from the beginning when none is given', async () => {
    given('First')
    expect((await read()).json().events).toHaveLength(1)
  })

  it('refuses a cursor that is not a number', async () => {
    expect((await read('?since=yesterday')).statusCode).toBe(400)
  })

  it('refuses a negative cursor rather than treating it as zero', async () => {
    expect((await read('?since=-1')).statusCode).toBe(400)
  })

  it('refuses a limit larger than the cap, rather than silently shrinking it', async () => {
    // A caller asking for 10,000 has misunderstood something, and an answer of
    // 500 that looks complete is worse than being told the limit.
    expect((await read('?since=0&limit=10000')).statusCode).toBe(400)
  })

  it('honours a limit it can use', async () => {
    given('First', 'Second', 'Third')
    expect((await read('?since=0&limit=2')).json().events).toHaveLength(2)
  })

  it('reports the end of a truncated page, not the end of the log', async () => {
    given('First', 'Second', 'Third')
    // Otherwise the reader skips what the limit held back.
    expect((await read('?since=0&limit=2')).json().cursor).toBe(2)
  })
})
