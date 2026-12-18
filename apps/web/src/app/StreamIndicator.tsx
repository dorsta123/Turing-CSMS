import { useStreamStatus } from '../events/context.js'

const LOOK = {
  connecting: { dot: 'bg-amber-400', label: 'connecting' },
  open: { dot: 'bg-emerald-500', label: 'live' },
  retrying: { dot: 'bg-red-500', label: 'reconnecting' },
} as const

/**
 * Whether what is on screen is still being kept up to date.
 *
 * Always visible, never a toast. Every screen in this app is partly a live
 * view, and a live view that has quietly stopped being live looks exactly like
 * a fleet where nothing is happening — the operator has to be able to tell
 * those apart at a glance, not be told once and then left to remember.
 */
export const StreamIndicator = () => {
  const status = useStreamStatus()
  const look = LOOK[status]

  return (
    <span className="inline-flex items-center gap-2 text-xs text-neutral-500">
      <span
        aria-hidden
        className={`size-2 rounded-full ${look.dot}`}
      />
      <span role="status">{look.label}</span>
    </span>
  )
}
