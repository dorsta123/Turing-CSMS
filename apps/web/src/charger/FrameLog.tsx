import { useState } from 'react'

import { useCsmsEvents } from '../events/context.js'
import { card, fieldLabel, subtle } from '../ui/styles.js'
import { type FrameLog as Log, appendEvent, emptyLog } from './frames.js'
import { FrameLine } from './FrameLine.js'

/**
 * Every frame in and out of this charger, as it happens.
 *
 * Live only. There is no history endpoint behind it, so the log starts empty
 * and says so: a screen opened after the fact shows nothing rather than
 * implying the charger has been silent.
 *
 * One line may be expanded at a time. Several open at once turns a log into a
 * page of JSON with the timeline lost somewhere inside it.
 */
export const FrameLog = ({ identity }: { identity: string }) => {
  const [log, setLog] = useState<Log>(emptyLog)
  const [expanded, setExpanded] = useState<number | undefined>(undefined)

  useCsmsEvents(event => setLog(held => appendEvent(held, identity, event)))

  return (
    <section aria-label="Live frames">
      <div className="flex items-baseline justify-between">
        <h2 className={fieldLabel}>Live frames</h2>
        {log.entries.length > 0 && <span className={subtle}>{log.entries.length} shown</span>}
      </div>

      <div className={`mt-2 divide-y divide-neutral-100 ${card}`}>
        {log.entries.length === 0 && (
          <p className={`p-4 ${subtle}`}>
            Nothing yet. Frames appear as the charger sends them; there is no history to replay.
          </p>
        )}

        {log.entries.map(entry =>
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
