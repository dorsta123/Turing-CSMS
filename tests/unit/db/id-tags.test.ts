import { afterEach, describe, expect, it } from 'vitest'

import * as idTagRepo from '../../../apps/server/src/db/repo/id-tags.js'
import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { freshDb } from '../../helpers/db.js'

let opened: OpenDatabase | undefined

afterEach(() => {
  opened?.close()
  opened = undefined
})

const db = (): OpenDatabase => {
  opened = freshDb()
  return opened
}

describe('the id-tag whitelist', () => {
  it('reads back a tag that was written', () => {
    const { db: handle } = db()
    idTagRepo.upsertIdTag(handle, { idTag: 'TAG-A', status: 'Accepted', label: 'Sahil' })

    expect(idTagRepo.findIdTag(handle, 'TAG-A')).toMatchObject({
      idTag: 'TAG-A',
      status: 'Accepted',
      label: 'Sahil',
    })
  })

  it('knows nothing of a tag never written, rather than guessing', () => {
    const { db: handle } = db()
    expect(idTagRepo.findIdTag(handle, 'TAG-NOPE')).toBeNull()
  })
})

describe('revoking a token', () => {
  it('blocks it without losing who it belongs to or when it was added', () => {
    const { db: handle } = db()
    const added = idTagRepo.upsertIdTag(handle, {
      idTag: 'TAG-A',
      status: 'Accepted',
      label: 'Sahil',
      at: new Date('2026-01-01T00:00:00.000Z'),
    })

    const blocked = idTagRepo.upsertIdTag(handle, { idTag: 'TAG-A', status: 'Blocked' })

    expect(blocked.status).toBe('Blocked')
    expect(blocked.label).toBe('Sahil')
    expect(blocked.createdAt).toBe(added.createdAt)
  })

  it('leaves no second row behind', () => {
    const { db: handle } = db()
    idTagRepo.upsertIdTag(handle, { idTag: 'TAG-A', status: 'Accepted' })
    idTagRepo.upsertIdTag(handle, { idTag: 'TAG-A', status: 'Blocked' })

    expect(idTagRepo.listIdTags(handle)).toHaveLength(1)
  })
})

describe('the status vocabulary', () => {
  it('refuses a status outside it, at the database rather than in code', () => {
    const { sqlite } = db()
    expect(() =>
      sqlite.prepare("insert into id_tags (id_tag, status) values ('TAG-X', 'Expired')").run()
    ).toThrow(/CHECK constraint failed/i)
  })
})
