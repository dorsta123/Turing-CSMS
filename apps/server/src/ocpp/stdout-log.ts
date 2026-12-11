import type { WireLogEntry, WireLogger } from './wire-log.js'

const ARROW: Record<WireLogEntry['direction'], string> = { in: '<--', out: '-->' }

/**
 * Print every frame, both directions, one line each.
 *
 * Phase 0's only requirement is that the wire is visible. The raw text is
 * printed as it crossed, not re-serialised from our own parse, so a message we
 * misread is still legible here.
 */
export const stdoutWireLogger: WireLogger = entry => {
  // Entries with no raw text are outcomes rather than frames; the frame they
  // refer to has already been printed, so only the verdict is interesting.
  if (entry.raw.length === 0) {
    if (entry.outcome == null) return
    const reason = entry.reason == null ? '' : ` — ${entry.reason}`
    console.log(`[ocpp] ${entry.identity} ${entry.outcome}${reason}`)
    return
  }

  const timing = entry.durationMs == null ? '' : ` (${entry.durationMs}ms)`
  console.log(
    `[ocpp] ${ARROW[entry.direction]} ${entry.identity} ${entry.raw}${timing}`
  )
}
