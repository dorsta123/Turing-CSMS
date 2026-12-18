import { wire } from '../ui/styles.js'
import { type FrameEvent, formatRaw } from './frames.js'

export interface FrameLineProps {
  readonly event: FrameEvent
  readonly expanded: boolean
  readonly onToggle: () => void
}

const ARROW = { in: '←', out: '→' } as const

const OUTCOME_COLOUR: Record<string, string> = {
  Accepted: 'text-emerald-700',
  Rejected: 'text-amber-700',
  TimedOut: 'text-red-700',
  Error: 'text-red-700',
}

/**
 * One frame, with its JSON a click away.
 *
 * The arrow points the way the frame went, with `in` meaning from the charger:
 * direction is the first thing to read when a log has two sides, and a word
 * would be read as a label instead.
 *
 * The whole line is the control. An operator scanning a log clicks the row
 * they are looking at, not a disclosure triangle beside it.
 */
export const FrameLine = ({ event, expanded, onToggle }: FrameLineProps) => (
  <div>
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      className="flex w-full items-baseline gap-3 px-4 py-1.5 text-left hover:bg-neutral-50"
    >
      <span aria-hidden className="w-3 text-neutral-400">
        {ARROW[event.direction]}
      </span>
      <span className="sr-only">{event.direction === 'in' ? 'from charger' : 'to charger'}</span>
      {/* To the millisecond: a call and its answer usually share a second, and
          without the rest the log's order would look arbitrary. */}
      <span className={`w-24 shrink-0 text-neutral-400 ${wire}`}>{event.at.slice(11, 23)}</span>
      <span className="grow text-sm font-medium">{event.action ?? 'frame'}</span>
      {event.outcome != null && (
        <span className={`text-xs ${OUTCOME_COLOUR[event.outcome] ?? 'text-neutral-500'}`}>
          {event.outcome}
        </span>
      )}
      {event.durationMs != null && (
        <span className="w-14 shrink-0 text-right text-xs text-neutral-500">
          {event.durationMs} ms
        </span>
      )}
    </button>

    {expanded && (
      <pre className={`overflow-x-auto bg-neutral-50 px-4 py-2 ${wire}`}>
        {formatRaw(event.raw)}
      </pre>
    )}
  </div>
)
