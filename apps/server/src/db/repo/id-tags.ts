import type { IdTagStatus } from '@turing/shared'
import { asc, eq } from 'drizzle-orm'

import type { Db } from '../open.js'
import { type IdTagRow, idTags } from '../schema/index.js'
import { utcNow } from './time.js'

/** A whitelisted token, as the operator and the Authorize handler see it. */
export interface IdTagRecord {
  readonly idTag: string
  readonly status: IdTagStatus
  readonly label: string | null
  readonly createdAt: string
}

const toRecord = (row: IdTagRow): IdTagRecord => ({
  idTag: row.idTag,
  status: row.status as IdTagStatus,
  label: row.label,
  createdAt: row.createdAt,
})

/**
 * One token, or nothing.
 *
 * Nothing is a real answer rather than a failure: an unknown token is the
 * commonest case on a fleet that anyone can present a card to, and the handler
 * turns it into `Invalid` without needing a row to say so.
 */
export const findIdTag = (db: Db, idTag: string): IdTagRecord | null => {
  const row = db.select().from(idTags).where(eq(idTags.idTag, idTag)).get()
  return row == null ? null : toRecord(row)
}

/**
 * Write a token, or change the one already there.
 *
 * Upsert rather than insert, because the operation an operator actually wants
 * is "this tag is now blocked", and making them delete and re-add would lose
 * the label and the original `created_at` for no reason.
 */
export const upsertIdTag = (
  db: Db,
  input: { idTag: string; status: IdTagStatus; label?: string | null; at?: Date }
): IdTagRecord => {
  // Only the fields actually given are overwritten. Passing no label means
  // "leave the label alone", not "erase it": the operation an operator reaches
  // for is blocking a tag, and that must not quietly discard whose it is.
  const changes =
    input.label === undefined ? { status: input.status } : { status: input.status, label: input.label }
  db.insert(idTags)
    .values({
      idTag: input.idTag,
      status: input.status,
      label: input.label ?? null,
      createdAt: utcNow(input.at ?? new Date()),
    })
    .onConflictDoUpdate({ target: idTags.idTag, set: changes })
    .run()
  const written = findIdTag(db, input.idTag)
  if (written == null) {
    throw new Error(`upsert of id tag '${input.idTag}' returned no row`)
  }
  return written
}

/** Every token, oldest first, for the screen that lists them. */
export const listIdTags = (db: Db): readonly IdTagRecord[] =>
  db.select().from(idTags).orderBy(asc(idTags.createdAt)).all().map(toRecord)

export const deleteIdTag = (db: Db, idTag: string): void => {
  db.delete(idTags).where(eq(idTags.idTag, idTag)).run()
}

/**
 * The status to answer for a tag, including the one no row can express.
 *
 * `Invalid` is what an unknown token gets: `id_tags` holds only the two states
 * a row can be in, so absence is the third answer and is decided here rather
 * than in each caller.
 */
export const statusFor = (db: Db, idTag: string): IdTagStatus | 'Invalid' =>
  findIdTag(db, idTag)?.status ?? 'Invalid'
