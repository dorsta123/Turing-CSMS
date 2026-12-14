import { type SQL, sql } from 'drizzle-orm'
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core'

/**
 * `column IN ('a', 'b')`, built from one of the shared status arrays.
 *
 * The values are inlined with `sql.raw` rather than interpolated. A template
 * interpolation becomes a bound parameter, and drizzle-kit renders a bound
 * parameter in DDL as a literal `?`, which SQLite rejects inside a CHECK
 * constraint — so `sql`${value}`` here would emit `in (?, ?, ?)` and the whole
 * migration would fail to apply. Quotes are doubled for correctness; the only
 * callers pass our own `as const` arrays.
 *
 * The point of all this is that the CHECK constraint and the TypeScript union
 * are generated from the same array, so a status cannot reach one and not the
 * other.
 */
export const oneOf = (column: SQLiteColumn, values: readonly string[]): SQL => {
  const list = values.map(value => `'${value.replaceAll("'", "''")}'`).join(', ')
  return sql`${column} in ${sql.raw(`(${list})`)}`
}

/** SQLite has no native boolean; 0 and 1 are the only values we allow. */
export const isBoolean = (column: SQLiteColumn): SQL => sql`${column} in (0, 1)`

/** Defaults to the current UTC time in the same ISO-8601 form we write. */
export const nowUtc = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`
