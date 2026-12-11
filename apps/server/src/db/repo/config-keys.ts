import type { ConfigKeyRecord } from '@turing/shared'
import { and, eq } from 'drizzle-orm'

import type { Db } from '../open.js'
import { chargerConfigKeys, type ConfigKeyRow } from '../schema/index.js'
import { utcNow } from './time.js'

const toRecord = (row: ConfigKeyRow): ConfigKeyRecord => ({
  chargerId: row.chargerId,
  key: row.key,
  value: row.value,
  readonly: row.readonly,
  readAt: row.readAt,
})

export interface ReportedKey {
  readonly key: string
  readonly value?: string
  readonly readonly: boolean
}

/**
 * Store what a GetConfiguration returned.
 *
 * Upsert rather than replace-all: a charger may answer a later GetConfiguration
 * with a subset of its keys, and deleting what it did not mention would throw
 * away facts we already know. Keys only ever disappear when the charger does.
 */
export const recordConfigKeys = (
  db: Db,
  chargerId: number,
  keys: readonly ReportedKey[],
  at: Date = new Date()
): void => {
  if (keys.length === 0) {
    return
  }
  const readAt = utcNow(at)
  db.transaction(tx => {
    for (const reported of keys) {
      const values = { value: reported.value ?? null, readonly: reported.readonly, readAt }
      tx.insert(chargerConfigKeys)
        .values({ chargerId, key: reported.key, ...values })
        .onConflictDoUpdate({
          target: [chargerConfigKeys.chargerId, chargerConfigKeys.key],
          set: values,
        })
        .run()
    }
  })
}

export const listConfigKeys = (db: Db, chargerId: number): ConfigKeyRecord[] =>
  db
    .select()
    .from(chargerConfigKeys)
    .where(eq(chargerConfigKeys.chargerId, chargerId))
    .orderBy(chargerConfigKeys.key)
    .all()
    .map(toRecord)

export const findConfigKey = (
  db: Db,
  chargerId: number,
  key: string
): ConfigKeyRecord | undefined => {
  const row = db
    .select()
    .from(chargerConfigKeys)
    .where(and(eq(chargerConfigKeys.chargerId, chargerId), eq(chargerConfigKeys.key, key)))
    .get()
  return row == null ? undefined : toRecord(row)
}
