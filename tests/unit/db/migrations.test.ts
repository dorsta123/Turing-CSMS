import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { applyMigrations } from '../../../apps/server/src/db/migrate-runner.js'
import { IN_MEMORY, openDatabase, type OpenDatabase } from '../../../apps/server/src/db/open.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase | undefined

afterEach(() => {
  opened?.close()
  opened = undefined
})

describe('applying the schema', () => {
  it('applies to an empty database', () => {
    opened = openDatabase(IN_MEMORY)
    expect(() => applyMigrations(opened!.db)).not.toThrow()
    const tables = opened.sqlite
      .prepare("select name from sqlite_master where type = 'table' order by name")
      .all() as { name: string }[]
    const names = tables.map(t => t.name)
    expect(names).toContain('chargers')
    expect(names).toContain('connectors')
    expect(names).toContain('charger_config_keys')
    expect(names).toContain('commands')
    expect(names).toContain('settings')
  })

  it('is idempotent, because it runs on every boot', () => {
    opened = freshDb()
    expect(() => {
      applyMigrations(opened!.db)
      applyMigrations(opened!.db)
    }).not.toThrow()
  })

  it('turns foreign keys on, which SQLite does not do by default', () => {
    opened = freshDb()
    expect(opened.sqlite.pragma('foreign_keys', { simple: true })).toBe(1)
  })
})

describe('the constraints actually bite', () => {
  beforeEach(() => {
    opened = freshDb()
  })

  const run = (sql: string) => () => opened!.sqlite.prepare(sql).run()

  it('refuses a second charger with the same identity', () => {
    seedCharger(opened!)
    expect(() => seedCharger(opened!)).toThrow(/UNIQUE/i)
  })

  it('treats identities as case-sensitive, because an OCPP identity is opaque', () => {
    seedCharger(opened!, { identity: 'CS-1' })
    expect(() => seedCharger(opened!, { identity: 'cs-1' })).not.toThrow()
  })

  it('refuses a registration status that is not one of the three', () => {
    const row = seedCharger(opened!)
    expect(
      run(`update chargers set registration_status = 'Maybe' where id = ${row.id}`)
    ).toThrow(/CHECK/i)
  })

  it('refuses a connection status we never defined', () => {
    const row = seedCharger(opened!)
    expect(run(`update chargers set connection_status = 'Flaky' where id = ${row.id}`)).toThrow(
      /CHECK/i
    )
  })

  it('refuses a connector status outside the nine', () => {
    const row = seedCharger(opened!)
    expect(
      run(`update connectors set status = 'Melted' where charger_id = ${row.id}`)
    ).toThrow(/CHECK/i)
  })

  it('allows a connector status of null, which means not yet reported', () => {
    const row = seedCharger(opened!)
    expect(run(`update connectors set status = null where charger_id = ${row.id}`)).not.toThrow()
  })

  it('refuses a blank identity', () => {
    expect(
      run("insert into chargers (identity, auth_key_hash) values ('   ', 'x')")
    ).toThrow(/CHECK/i)
  })

  it('refuses a heartbeat interval outside the allowed range', () => {
    const row = seedCharger(opened!)
    expect(run(`update chargers set heartbeat_interval_s = 5 where id = ${row.id}`)).toThrow(
      /CHECK/i
    )
    expect(run(`update chargers set heartbeat_interval_s = 999999 where id = ${row.id}`)).toThrow(
      /CHECK/i
    )
  })

  it('refuses a command status we never defined', () => {
    const row = seedCharger(opened!)
    expect(
      run(
        `insert into commands (charger_id, action, request_payload, status)
         values (${row.id}, 'Reset', '{}', 'Maybe')`
      )
    ).toThrow(/CHECK/i)
  })

  it('refuses a boolean column holding something other than 0 or 1', () => {
    const row = seedCharger(opened!)
    expect(run(`update chargers set needs_onboarding = 2 where id = ${row.id}`)).toThrow(/CHECK/i)
  })

  it('refuses a connector row for a charger that does not exist', () => {
    expect(
      run('insert into connectors (charger_id, connector_number) values (999, 1)')
    ).toThrow(/FOREIGN KEY/i)
  })

  it('refuses two rows for one connector of one charger', () => {
    const row = seedCharger(opened!)
    expect(
      run(`insert into connectors (charger_id, connector_number) values (${row.id}, 1)`)
    ).toThrow(/UNIQUE|PRIMARY/i)
  })

  it('refuses a negative connector number', () => {
    const row = seedCharger(opened!)
    expect(
      run(`insert into connectors (charger_id, connector_number) values (${row.id}, -1)`)
    ).toThrow(/CHECK/i)
  })
})

describe('deleting a charger', () => {
  beforeEach(() => {
    opened = freshDb()
  })

  it('takes its connectors, config keys and commands with it', () => {
    const row = seedCharger(opened!)
    const { sqlite } = opened!
    sqlite
      .prepare('insert into charger_config_keys (charger_id, key, value) values (?, ?, ?)')
      .run(row.id, 'HeartbeatInterval', '300')
    sqlite
      .prepare('insert into commands (charger_id, action, request_payload) values (?, ?, ?)')
      .run(row.id, 'Reset', '{}')

    sqlite.prepare('delete from chargers where id = ?').run(row.id)

    const count = (table: string) =>
      (sqlite.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n
    expect(count('connectors')).toBe(0)
    expect(count('charger_config_keys')).toBe(0)
    expect(count('commands')).toBe(0)
  })
})
