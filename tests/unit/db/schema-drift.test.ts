import { readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { applyMigrations, migrationsFolder } from '../../../apps/server/src/db/migrate-runner.js'
import {
  IN_MEMORY,
  type OpenDatabase,
  openDatabase,
} from '../../../apps/server/src/db/open.js'
import * as schema from '../../../apps/server/src/db/schema/index.js'

/**
 * The committed .sql is what production applies, but the TypeScript schema is
 * what the repositories build their queries from. Nothing links the two except
 * someone remembering to run `db:generate`, so a constraint can be added in
 * TypeScript, never reach a database, and go unnoticed — every other test in
 * this directory would still pass, because they all create their tables from
 * the .sql.
 *
 * This regenerates the DDL from the TypeScript and compares. It is the only
 * test here that would fail if the two drifted apart.
 */

// drizzle-kit's programmatic API is CJS and uses dynamic require internally,
// so it cannot be imported as ESM. It is also a devDependency of the server
// rather than of the workspace root, hence resolving from there.
const requireFromServer = createRequire(
  fileURLToPath(new URL('../../../apps/server/package.json', import.meta.url))
)

interface DrizzleKitApi {
  generateSQLiteDrizzleJson: (tables: Record<string, unknown>) => Promise<unknown>
  generateSQLiteMigration: (from: unknown, to: unknown) => Promise<string[]>
}

const { generateSQLiteDrizzleJson, generateSQLiteMigration } = requireFromServer(
  'drizzle-kit/api'
) as DrizzleKitApi
/** Whitespace, quoting style and trailing semicolons differ between renderings. */
const normalise = (statement: string): string =>
  statement
    .replaceAll(/[`"]/g, '')
    .replaceAll(/\s+/g, ' ')
    .replace(/;\s*$/, '')
    .replace(/^CREATE TABLE IF NOT EXISTS /i, 'CREATE TABLE ')
    .trim()

/** The DDL drizzle would emit for the TypeScript schema, from nothing. */
const schemaStatements = async (): Promise<string[]> => {
  const empty = await generateSQLiteDrizzleJson({})
  const current = await generateSQLiteDrizzleJson({ ...schema })
  return await generateSQLiteMigration(empty, current)
}

/**
 * What a database looks like once something has been applied to it.
 *
 * Comparing end state rather than the statements themselves, because the two
 * routes legitimately differ in how they get there: SQLite cannot add a column
 * to a table that has CHECK constraints, so drizzle-kit rewrites the table —
 * create, copy, drop, rename — and a sequence like that can never read the
 * same as a single CREATE TABLE. The question worth asking is whether the two
 * arrive at the same schema, not whether they took the same path.
 */
const shapeOf = (apply: (opened: OpenDatabase) => void): string[] => {
  const opened = openDatabase(IN_MEMORY)
  try {
    apply(opened)
    return opened.sqlite
      .prepare(
        `select sql from sqlite_master
         where sql is not null
           and type in ('table', 'index')
           and name not like 'sqlite_%'
           and name not like '__drizzle%'`
      )
      .all()
      .map(row => normalise((row as { sql: string }).sql))
      .sort()
  } finally {
    opened.close()
  }
}

const fromMigrations = (): string[] => shapeOf(opened => applyMigrations(opened.db))

const fromSchema = async (): Promise<string[]> => {
  const statements = await schemaStatements()
  return shapeOf(opened => {
    for (const statement of statements) {
      opened.sqlite.exec(statement)
    }
  })
}

describe('the committed migrations match the schema', () => {
  it('has at least one migration to compare against', async () => {
    expect((await readdir(migrationsFolder)).filter(f => f.endsWith('.sql'))).not.toHaveLength(0)
  })

  it('creates exactly the tables and constraints the schema declares', async () => {
    // If this fails, run `pnpm --filter @turing/server db:generate` and commit
    // the new migration — the schema changed and no database knows about it.
    expect(fromMigrations()).toEqual(await fromSchema())
  })

  it('creates the views the migrations declare by hand', () => {
    // drizzle-kit does not generate views, so meter_readings exists only in the
    // committed .sql and is excluded from the comparison above. It still has to
    // be there, or every chart and agent query over readings breaks.
    const opened = openDatabase(IN_MEMORY)
    try {
      applyMigrations(opened.db)
      const views = opened.sqlite
        .prepare("select name from sqlite_master where type = 'view'")
        .all()
        .map(row => (row as { name: string }).name)
      expect(views).toContain('meter_readings')
    } finally {
      opened.close()
    }
  })
})

describe('the status vocabularies reach the database', () => {
  // These assert on the generated DDL rather than the file, so they fail if
  // the CHECK constraints stop being generated from the shared arrays.
  it('constrains every status column with literal values, not placeholders', async () => {
    const ddl = (await schemaStatements()).join('\n')
    expect(ddl).toContain("'Pending', 'Accepted', 'Rejected'")
    expect(ddl).toContain("'NeverSeen', 'Online', 'Offline'")
    expect(ddl).toContain("'Available', 'Preparing', 'Charging'")
    expect(ddl).toContain("'Active', 'Completed', 'Orphaned'")
    expect(ddl).toContain(
      "'Pending', 'PendingApproval', 'Accepted', 'Rejected', 'TimedOut', 'Fulfilled', 'Error'"
    )
    // A bound parameter renders as `?` in DDL and SQLite rejects it inside a
    // CHECK, so a single one of these would make the migration unappliable.
    expect(ddl).not.toContain('CHECK("chargers"."registration_status" in (?')
  })

  it('cascades every child table from its charger', async () => {
    const ddl = await schemaStatements()
    const cascading = ddl.filter(s => s.includes('ON DELETE cascade'))
    // connectors, charger_config_keys, commands, transactions, meter_values.
    expect(cascading).toHaveLength(5)
  })
})
