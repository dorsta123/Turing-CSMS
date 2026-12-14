import { readFile, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { migrationsFolder } from '../../../apps/server/src/db/migrate-runner.js'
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

/** Whitespace and trailing semicolons differ between the two renderings. */
const normalise = (statement: string): string =>
  statement.replaceAll(/\s+/g, ' ').replace(/;\s*$/, '').trim()

const fromSchema = async (): Promise<string[]> => {
  const empty = await generateSQLiteDrizzleJson({})
  const current = await generateSQLiteDrizzleJson({ ...schema })
  return (await generateSQLiteMigration(empty, current)).map(normalise).sort()
}

const fromMigrations = async (): Promise<string[]> => {
  const files = (await readdir(migrationsFolder)).filter(f => f.endsWith('.sql')).sort()
  const statements: string[] = []
  for (const file of files) {
    const text = await readFile(join(migrationsFolder, file), 'utf8')
    statements.push(...text.split('--> statement-breakpoint').map(normalise).filter(s => s !== ''))
  }
  return statements.sort()
}

describe('the committed migrations match the schema', () => {
  it('has at least one migration to compare against', async () => {
    expect((await fromMigrations()).length).toBeGreaterThan(0)
  })

  it('creates exactly the tables and constraints the schema declares', async () => {
    // If this fails, run `pnpm --filter @turing/server db:generate` and commit
    // the new migration — the schema changed and no database knows about it.
    expect(await fromMigrations()).toEqual(await fromSchema())
  })
})

describe('the status vocabularies reach the database', () => {
  // These assert on the generated DDL rather than the file, so they fail if
  // the CHECK constraints stop being generated from the shared arrays.
  it('constrains every status column with literal values, not placeholders', async () => {
    const ddl = (await fromSchema()).join('\n')
    expect(ddl).toContain("'Pending', 'Accepted', 'Rejected'")
    expect(ddl).toContain("'NeverSeen', 'Online', 'Offline'")
    expect(ddl).toContain("'Available', 'Preparing', 'Charging'")
    expect(ddl).toContain("'Pending', 'Accepted', 'Rejected', 'TimedOut', 'Error'")
    // A bound parameter renders as `?` in DDL and SQLite rejects it inside a
    // CHECK, so a single one of these would make the migration unappliable.
    expect(ddl).not.toContain('CHECK("chargers"."registration_status" in (?')
  })

  it('cascades every child table from its charger', async () => {
    const ddl = await fromSchema()
    const cascading = ddl.filter(s => s.includes('ON DELETE cascade'))
    expect(cascading).toHaveLength(3)
  })
})
