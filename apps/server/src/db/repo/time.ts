/**
 * One spelling of "now" for the whole database layer.
 *
 * Every timestamp we write is UTC ISO-8601 with milliseconds (§6.3), matching
 * the SQLite column defaults exactly, so a row written by the application and
 * one written by a default sort against each other correctly.
 */
export const utcNow = (at: Date = new Date()): string => at.toISOString()

/** A clock the caller can replace, which is the only way to test a watchdog. */
export type Clock = () => Date

export const systemClock: Clock = () => new Date()
