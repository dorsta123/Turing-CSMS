import { type Settings, settingsSchema } from '@turing/shared'
import { eq } from 'drizzle-orm'

import type { Db } from '../open.js'
import { settings } from '../schema/index.js'
import { utcNow } from './time.js'

/**
 * What the settings are when the table is empty, which it is on a fresh
 * database and after any setting is added.
 *
 * `allowUnknownChargers` is off: a charger we were never told about is far
 * more likely to be a misconfiguration or a stranger than a charger we meant
 * to adopt, and silently adopting it is the kind of convenience that becomes a
 * security hole (§5.1).
 */
export const DEFAULT_SETTINGS: Settings = {
  allowUnknownChargers: false,
}

const KEYS = Object.keys(DEFAULT_SETTINGS) as readonly (keyof Settings)[]

/**
 * Read the settings, falling back per key.
 *
 * A row holding JSON we cannot parse, or a value the schema rejects, is
 * treated as absent rather than fatal. A hand-edited database should not stop
 * the server from booting.
 */
export const readSettings = (db: Db): Settings => {
  const stored = new Map(db.select().from(settings).all().map(row => [row.key, row.value]))
  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS }
  for (const key of KEYS) {
    const raw = stored.get(key)
    if (raw == null) continue
    try {
      merged[key] = JSON.parse(raw)
    } catch {
      // Leave the default in place.
    }
  }
  const parsed = settingsSchema.safeParse(merged)
  return parsed.success ? parsed.data : DEFAULT_SETTINGS
}

/** Write only the keys given; the rest keep whatever they had. */
export const writeSettings = (db: Db, patch: Partial<Settings>, at: Date = new Date()): Settings => {
  const updatedAt = utcNow(at)
  db.transaction(tx => {
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue
      const values = { value: JSON.stringify(value), updatedAt }
      tx.insert(settings)
        .values({ key, ...values })
        .onConflictDoUpdate({ target: settings.key, set: values })
        .run()
    }
  })
  return readSettings(db)
}

export const clearSetting = (db: Db, key: keyof Settings): void => {
  db.delete(settings).where(eq(settings.key, key)).run()
}
