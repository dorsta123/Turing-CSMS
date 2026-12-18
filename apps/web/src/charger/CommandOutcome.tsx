import type { CommandRecord } from '@turing/shared'

import type { CommandState } from '../query/commands.js'
import { subtle } from '../ui/styles.js'

/** The charger's response to a command, parsed, or `{}` when it gave none. */
export const responseOf = (command: CommandRecord): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(command.responsePayload ?? '{}')
    return typeof parsed === 'object' && parsed != null ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export type Tone = 'ok' | 'warn' | 'bad'

export const TONE: Record<Tone, string> = {
  ok: 'text-emerald-700',
  warn: 'text-amber-700',
  bad: 'text-red-600',
}

export interface Description {
  readonly tone: Tone
  readonly text: string
}

/**
 * A command that never got an answer, in words — the same for every action.
 * Undefined when the charger did answer, for the action's own wording.
 */
export const unanswered = (command: CommandRecord): Description | undefined => {
  if (command.status === 'TimedOut') return { tone: 'bad', text: 'No answer from the charger within 30 s.' }
  if (command.status === 'Error') {
    return {
      tone: 'bad',
      text: `The charger answered with an error: ${command.errorCode ?? 'unknown'}${
        command.errorDescription ? ` — ${command.errorDescription}` : ''
      }`,
    }
  }
  if (command.status === 'Pending') return { tone: 'warn', text: 'Still waiting for the charger.' }
  return undefined
}

/** Where a command is, from sending to the charger's answer, in one line. */
export const Outcome = ({
  state,
  describe,
}: {
  state: CommandState
  describe: (command: CommandRecord) => Description
}) => {
  if (state.phase === 'idle') return null
  if (state.phase === 'sending') return <p className={subtle}>Sending…</p>
  if (state.phase === 'waiting') return <p className={subtle}>Waiting for the charger to answer…</p>
  if (state.phase === 'failed') return <p className={`text-sm ${TONE.bad}`}>{state.message}</p>

  const { tone, text } = describe(state.command)
  return (
    <p className="text-sm">
      <span className={TONE[tone]}>{text}</span>
      {state.command.durationMs != null && (
        <span className="text-neutral-400"> · {state.command.durationMs} ms</span>
      )}
    </p>
  )
}
