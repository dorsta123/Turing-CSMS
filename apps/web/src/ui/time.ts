/**
 * How long ago something happened, in as few characters as a table column has.
 *
 * Coarse on purpose: the point of a "last seen" column is to answer "is this
 * charger talking to us", and to that question "4m" and "4m12s" are the same
 * answer. Anything over a day is given as a date, because by then the elapsed
 * time has stopped being the useful part.
 */
export const timeAgo = (iso: string | null, now: Date): string => {
  if (iso == null) return 'never'

  const then = new Date(iso)
  const seconds = Math.floor((now.getTime() - then.getTime()) / 1000)

  // A charger's clock may be ahead of ours (§6.2 keeps its timestamp as the
  // event time), and "in 3 minutes" in a last-seen column reads as a bug.
  if (seconds < 0) return 'just now'
  if (seconds < 10) return 'just now'
  if (seconds < 60) return `${seconds}s ago`
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)}h ago`
  return then.toISOString().slice(0, 10)
}

/** The charger's own timestamp, spelled out, for somewhere there is room. */
export const exactTime = (iso: string | null): string =>
  iso == null ? 'never' : new Date(iso).toISOString().replace('T', ' ').slice(0, 19) + 'Z'
