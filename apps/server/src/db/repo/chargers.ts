import type { ChargerRecord, RegistrationStatus } from '@turing/shared'
import { eq, sql } from 'drizzle-orm'

import type { Db } from '../open.js'
import { type ChargerRow, chargers } from '../schema/index.js'
import { utcNow } from './time.js'

/** Strip the credential hash; nothing above this layer has any use for it. */
export const toRecord = (row: ChargerRow): ChargerRecord => ({
  id: row.id,
  identity: row.identity,
  registrationStatus: row.registrationStatus as ChargerRecord['registrationStatus'],
  connectionStatus: row.connectionStatus as ChargerRecord['connectionStatus'],
  vendor: row.vendor,
  model: row.model,
  serialNumber: row.serialNumber,
  firmwareVersion: row.firmwareVersion,
  connectorCount: row.connectorCount,
  heartbeatIntervalS: row.heartbeatIntervalS,
  onboardedAt: row.onboardedAt,
  needsOnboarding: row.needsOnboarding,
  lastSeenAt: row.lastSeenAt,
  createdAt: row.createdAt,
})

export interface InsertCharger {
  readonly identity: string
  readonly authKeyHash: string
  readonly vendor?: string
  readonly model?: string
  readonly serialNumber?: string
  readonly firmwareVersion?: string
  readonly connectorCount: number
  readonly heartbeatIntervalS: number
  readonly registrationStatus?: RegistrationStatus
}

export const insertCharger = (db: Db, input: InsertCharger): ChargerRow => {
  const [row] = db.insert(chargers).values({ ...input, createdAt: utcNow() }).returning().all()
  if (row == null) {
    // Narrowing, not a runtime case: an INSERT either returns its row or
    // throws, so no test can reach this and a mutation test cannot catch its
    // removal. It exists because `all()[0]` is typed as possibly undefined.
    throw new Error(`insert of charger '${input.identity}' returned no row`)
  }
  return row
}

/** The full row, credential hash included — only the upgrade handler wants this. */
export const findChargerByIdentity = (db: Db, identity: string): ChargerRow | undefined =>
  db.select().from(chargers).where(eq(chargers.identity, identity)).get()

export const findChargerById = (db: Db, id: number): ChargerRow | undefined =>
  db.select().from(chargers).where(eq(chargers.id, id)).get()

export const listChargers = (db: Db): ChargerRecord[] =>
  db.select().from(chargers).orderBy(chargers.identity).all().map(toRecord)

export const updateCharger = (
  db: Db,
  id: number,
  patch: Partial<Omit<ChargerRow, 'id' | 'identity' | 'createdAt'>>
): ChargerRow | undefined =>
  db.update(chargers).set(patch).where(eq(chargers.id, id)).returning().get()

/**
 * Touched by every inbound frame, so it is a single targeted UPDATE rather
 * than a read-modify-write: at fifty chargers heartbeating this is the hottest
 * statement in the system.
 */
export const touchCharger = (db: Db, id: number, at: Date = new Date()): void => {
  db.update(chargers).set({ lastSeenAt: utcNow(at) }).where(eq(chargers.id, id)).run()
}

/**
 * Every charger we believe is connected.
 *
 * The watchdog sweeps these rather than the whole table: a fleet is mostly
 * chargers that are already Offline, and re-deciding that about each of them
 * on a timer is work that can never change anything.
 */
export const listOnline = (db: Db): ChargerRecord[] =>
  db
    .select()
    .from(chargers)
    .where(eq(chargers.connectionStatus, 'Online'))
    .all()
    .map(toRecord)

/** No socket survives a restart, so nothing may still claim to be online. */
export const markAllOffline = (db: Db): number => {
  const result = db
    .update(chargers)
    .set({ connectionStatus: 'Offline' })
    .where(eq(chargers.connectionStatus, 'Online'))
    .run()
  return result.changes
}

export const deleteCharger = (db: Db, id: number): boolean =>
  db.delete(chargers).where(eq(chargers.id, id)).run().changes > 0

export const countChargers = (db: Db): number =>
  db.select({ n: sql<number>`count(*)` }).from(chargers).get()?.n ?? 0
