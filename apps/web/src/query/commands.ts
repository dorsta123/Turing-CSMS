import { useQueryClient } from '@tanstack/react-query'
import type { CommandRecord, SendCommandInput } from '@turing/shared'
import { useCallback, useEffect, useRef, useState } from 'react'

import { fetchCommand, sendCommand } from '../api/commands.js'
import { useCsmsEvents } from '../events/context.js'
import { queryKeys } from './keys.js'

export type CommandState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'sending' }
  | { readonly phase: 'waiting', readonly commandId: number }
  | { readonly phase: 'done', readonly command: CommandRecord }
  | { readonly phase: 'failed', readonly message: string }

/**
 * How long to wait for `command.resolved` before reading the command anyway.
 *
 * Past the server's own 30s call timeout, so by then the command has resolved
 * one way or another — this only matters when the event itself was lost, which
 * a stream that dropped or fell behind can do.
 */
export const RESOLVE_FALLBACK_MS = 35_000

/**
 * Send one command to a charger and follow it to its outcome.
 *
 * The POST answers with an id at once; the outcome arrives on the event stream
 * as `command.resolved`, and the record — the charger's response included —
 * is then read back. Resolutions are remembered as they pass, because on a
 * fast charger the event can arrive before the POST's own answer does.
 *
 * Once a command resolves, the charger's detail is refetched: a command can
 * change its configuration, which no event carries.
 */
export const useSendCommand = (identity: string) => {
  const client = useQueryClient()
  const [state, setState] = useState<CommandState>({ phase: 'idle' })
  const resolved = useRef(new Set<number>())
  const waitingFor = useRef<number | undefined>(undefined)

  const settle = useCallback(
    async (commandId: number): Promise<void> => {
      if (waitingFor.current !== commandId) return
      waitingFor.current = undefined
      try {
        const { command } = await fetchCommand(commandId)
        setState({ phase: 'done', command })
      } catch (cause) {
        setState({ phase: 'failed', message: cause instanceof Error ? cause.message : String(cause) })
      }
      void client.invalidateQueries({ queryKey: queryKeys.charger(identity) })
    },
    [client, identity]
  )

  useCsmsEvents(event => {
    if (event.type !== 'command.resolved') return
    resolved.current.add(event.commandId)
    void settle(event.commandId)
  })

  useEffect(() => {
    if (state.phase !== 'waiting') return
    const timer = setTimeout(() => void settle(state.commandId), RESOLVE_FALLBACK_MS)
    return () => clearTimeout(timer)
  }, [state, settle])

  const send = useCallback(
    async (input: SendCommandInput): Promise<void> => {
      setState({ phase: 'sending' })
      try {
        const { commandId } = await sendCommand(identity, input)
        waitingFor.current = commandId
        setState({ phase: 'waiting', commandId })
        if (resolved.current.has(commandId)) await settle(commandId)
      } catch (cause) {
        setState({ phase: 'failed', message: cause instanceof Error ? cause.message : String(cause) })
      }
    },
    [identity, settle]
  )

  const busy = state.phase === 'sending' || state.phase === 'waiting'
  return { state, send, busy }
}
