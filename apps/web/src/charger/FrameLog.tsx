import { useState } from 'react'

import { useCsmsEvents } from '../events/context.js'
import { card, fieldLabel, subtle } from '../ui/styles.js'
import { type FrameLog as Log, appendEvent, emptyLog } from './frames.js'
import { FrameLine } from './FrameLine.js'

/**
 * Collect every frame in and out of one charger, from when this is mounted.
 *
 * Kept apart from the component that shows the log so that it can live above
 * the charger's tabs: mounted with a tab, the log would start again empty
 * every time the operator switched to it — and lose exactly the frames of the
 * command they had just sent from the other one.
 *
 * Moving to another charger starts a fresh log rather than carrying the last
 * charger's frames into this one's screen.
 */
export const useFrameLog = (identity: string): Log => {
  const [held, setHeld] = useState<{ identity: string, log: Log }>(() => ({
    identity,
    log: emptyLog(),
  }))

  useCsmsEvents(event =>
    setHeld(current => {
      const log = current.identity === identity ? current.log : emptyLog()
      const next = appendEvent(log, identity, event)
      return next === log && current.identity === identity ? current : { identity, log: next }
    })
  )

  return held.identity === identity ? held.log : emptyLog()
}

type Order = 'newest' | 'oldest'

const ORDERS: readonly { value: Order, label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
]

/**
 * Every frame in and out of this charger, as it happens.
 *
 * Sorted by time. Newest first by default, so the latest frame is in view
 * without scrolling; oldest first reads an exchange top to bottom, a call
 * above its answer.
 *
 * Live only. There is no history endpoint behind it, so the log starts empty
 * and says so: a screen opened after the fact shows nothing rather than
 * implying the charger has been silent.
 *
 * One line may be expanded at a time. Several open at once turns a log into a
 * page of JSON with the timeline lost somewhere inside it.
 */
export const FrameLog = ({ log }: { log: Log }) => {
  const [expanded, setExpanded] = useState<number | undefined>(undefined)
  const [order, setOrder] = useState<Order>('newest')
  const entries = order === 'newest' ? log.entries : [...log.entries].reverse()

  return (
    <section aria-label="Live frames">
      <div className="flex items-center justify-between gap-3">
        <h2 className={fieldLabel}>Live frames</h2>
        <div className="flex items-center gap-3">
          {log.entries.length > 0 && <span className={subtle}>{log.entries.length} shown</span>}
          <div role="group" aria-label="Order" className="flex rounded-md border border-neutral-300 p-0.5">
            {ORDERS.map(option => (
              <button
                key={option.value}
                type="button"
                aria-pressed={order === option.value}
                onClick={() => setOrder(option.value)}
                className={`rounded px-2 py-0.5 text-xs font-medium ${
                  order === option.value
                    ? 'bg-neutral-900 text-white'
                    : 'text-neutral-600 hover:bg-neutral-100'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className={`mt-2 divide-y divide-neutral-100 ${card}`}>
        {log.entries.length === 0 && (
          <p className={`p-4 ${subtle}`}>
            Nothing yet. Frames appear as the charger sends them; there is no history to replay.
          </p>
        )}

        {entries.map(entry =>
          entry.kind === 'gap' ? (
            <p key={entry.id} className="px-4 py-2 text-xs text-amber-800">
              {entry.dropped} event{entry.dropped === 1 ? '' : 's'} dropped — this browser was
              behind.
            </p>
          ) : (
            <FrameLine
              key={entry.id}
              event={entry.event}
              expanded={expanded === entry.id}
              onToggle={() => setExpanded(expanded === entry.id ? undefined : entry.id)}
            />
          )
        )}
      </div>
    </section>
  )
}
