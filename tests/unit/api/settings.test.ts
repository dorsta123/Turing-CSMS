import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { settingsRepo } from '../../../apps/server/src/db/repo/index.js'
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

const get = async () => await app.inject({ method: 'GET', url: '/api/settings' })
const patch = async (payload: unknown) =>
  await app.inject({ method: 'PATCH', url: '/api/settings', payload: payload as never })

describe('reading the settings', () => {
  it('answers with the defaults on a fresh database', async () => {
    const response = await get()
    expect(response.statusCode).toBe(200)
    // Adopting a charger we were never told about is the kind of convenience
    // that becomes a security hole (§5.1), so it is off until asked for.
    expect(response.json()).toEqual({ allowUnknownChargers: false })
  })

  it('answers with what was stored', async () => {
    settingsRepo.writeSettings(opened.db, { allowUnknownChargers: true })
    expect((await get()).json()).toEqual({ allowUnknownChargers: true })
  })

  it('falls back to the default when a row holds nonsense', async () => {
    // A hand-edited database should not stop the API from answering.
    opened.sqlite
      .prepare('insert into settings (key, value, updated_at) values (?, ?, ?)')
      .run('allowUnknownChargers', 'not json at all', '2026-12-14T12:00:00.000Z')
    expect((await get()).json()).toEqual({ allowUnknownChargers: false })
  })
})

describe('changing the settings', () => {
  it('turns a setting on and answers with what the server now believes', async () => {
    const response = await patch({ allowUnknownChargers: true })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ allowUnknownChargers: true })
  })

  it('stores the change', async () => {
    await patch({ allowUnknownChargers: true })
    expect(settingsRepo.readSettings(opened.db)).toEqual({ allowUnknownChargers: true })
  })

  it('turns it off again', async () => {
    await patch({ allowUnknownChargers: true })
    expect((await patch({ allowUnknownChargers: false })).json())
      .toEqual({ allowUnknownChargers: false })
  })

  it('leaves settings the body does not name alone', async () => {
    // PATCH, not PUT: adding a setting later cannot make an old client
    // silently reset it by omission.
    await patch({ allowUnknownChargers: true })
    const response = await patch({})
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ allowUnknownChargers: true })
  })

  it('refuses a value of the wrong type', async () => {
    const response = await patch({ allowUnknownChargers: 'yes' })
    expect(response.statusCode).toBe(400)
    expect(response.json().details[0].path).toBe('allowUnknownChargers')
    expect(settingsRepo.readSettings(opened.db)).toEqual({ allowUnknownChargers: false })
  })

  it('refuses a string that merely looks like a setting', async () => {
    expect((await patch({ allowUnknownChargers: 1 })).statusCode).toBe(400)
    expect((await patch({ allowUnknownChargers: null })).statusCode).toBe(400)
  })

  it('ignores a key this build knows nothing about', async () => {
    const response = await patch({ allowUnknownChargers: true, somethingElse: 'x' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ allowUnknownChargers: true })
  })

  it('refuses a body that is not an object', async () => {
    expect((await patch([])).statusCode).toBe(400)
  })

  it('changes nothing when it refuses', async () => {
    await patch({ allowUnknownChargers: true })
    await patch({ allowUnknownChargers: 'no' })
    expect(settingsRepo.readSettings(opened.db)).toEqual({ allowUnknownChargers: true })
  })
})
