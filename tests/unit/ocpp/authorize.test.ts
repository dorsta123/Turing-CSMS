import { describe, expect, it } from 'vitest'

import { dispatchFrame } from '../../../apps/server/src/ocpp/dispatch.js'
import {
  type CallFrame,
  type CallResultFrame,
  MessageType,
} from '../../../apps/server/src/ocpp/frames.js'
import {
  type AuthorizePort,
  type AuthorizeRefusal,
  authorizeHandler,
} from '../../../apps/server/src/ocpp/handler-authorize.js'
import type { HandlerContext, HandlerTable } from '../../../apps/server/src/ocpp/handlers.js'

const context = {
  identity: 'CS-1',
  connection: { identity: 'CS-1' },
  receivedAt: new Date('2026-12-24T12:00:00.000Z'),
} as unknown as HandlerContext

const answer = async (
  payload: Record<string, unknown>,
  handlers: HandlerTable
): Promise<Record<string, unknown>> => {
  const frame: CallFrame = { type: MessageType.Call, id: 'm1', action: 'Authorize', payload }
  const reply = await dispatchFrame(frame, handlers, context)
  expect(reply?.type, `expected Authorize to be answered, got ${JSON.stringify(reply)}`).toBe(
    MessageType.CallResult
  )
  return (reply as CallResultFrame).payload
}

/** A whitelist holding exactly the tags given, and nothing else. */
const whitelist = (tags: Record<string, 'Accepted' | 'Blocked'>): AuthorizePort => ({
  findIdTag: idTag => {
    const status = tags[idTag]
    return status == null ? null : { idTag, status }
  },
})

const handlersWith = (port: AuthorizePort): HandlerTable =>
  new Map([['Authorize', authorizeHandler({ idTags: port })]])

describe('authorising a token', () => {
  it('accepts a tag the whitelist holds', async () => {
    const handlers = handlersWith(whitelist({ 'TAG-A': 'Accepted' }))
    await expect(answer({ idTag: 'TAG-A' }, handlers)).resolves.toEqual({
      idTagInfo: { status: 'Accepted' },
    })
  })
})

describe('authorising a token the whitelist does not hold', () => {
  it('refuses it as Invalid, which needs no row to say so', async () => {
    const handlers = handlersWith(whitelist({ 'TAG-A': 'Accepted' }))
    await expect(answer({ idTag: 'TAG-UNKNOWN' }, handlers)).resolves.toEqual({
      idTagInfo: { status: 'Invalid' },
    })
  })
})

describe('authorising a token the whitelist has blocked', () => {
  it('refuses it as Blocked, which is a different answer from unknown', async () => {
    const handlers = handlersWith(whitelist({ 'TAG-B': 'Blocked' }))
    await expect(answer({ idTag: 'TAG-B' }, handlers)).resolves.toEqual({
      idTagInfo: { status: 'Blocked' },
    })
  })

  it('offers no expiry or parent tag, because neither is modelled', async () => {
    const handlers = handlersWith(whitelist({ 'TAG-A': 'Accepted' }))
    const reply = await answer({ idTag: 'TAG-A' }, handlers)
    expect(reply.idTagInfo).not.toHaveProperty('expiryDate')
    expect(reply.idTagInfo).not.toHaveProperty('parentIdTag')
  })
})

describe('a refusal that can be explained afterwards', () => {
  it('reports the refusal, with the answer actually given', async () => {
    const refusals: AuthorizeRefusal[] = []
    const handlers: HandlerTable = new Map([
      [
        'Authorize',
        authorizeHandler({
          idTags: whitelist({ 'TAG-B': 'Blocked' }),
          onRefusal: refusal => refusals.push(refusal),
        }),
      ],
    ])

    await answer({ idTag: 'TAG-B' }, handlers)
    await answer({ idTag: 'TAG-NOPE' }, handlers)

    expect(refusals).toEqual([
      { identity: 'CS-1', idTag: 'TAG-B', status: 'Blocked', at: context.receivedAt },
      { identity: 'CS-1', idTag: 'TAG-NOPE', status: 'Invalid', at: context.receivedAt },
    ])
  })

  it('says nothing when the tag was accepted', async () => {
    const refusals: AuthorizeRefusal[] = []
    const handlers: HandlerTable = new Map([
      [
        'Authorize',
        authorizeHandler({
          idTags: whitelist({ 'TAG-A': 'Accepted' }),
          onRefusal: refusal => refusals.push(refusal),
        }),
      ],
    ])

    await answer({ idTag: 'TAG-A' }, handlers)
    expect(refusals).toEqual([])
  })
})
