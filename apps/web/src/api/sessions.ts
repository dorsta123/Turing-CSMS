import type { SessionDetailResponse, SessionListResponse } from '../sessions/records.js'

import { apiPost, apiRequest } from './request.js'

/** Every session, newest first, however it ended. */
export const fetchSessions = async (): Promise<SessionListResponse> =>
  apiRequest<SessionListResponse>('/sessions')

/** Only what is charging right now. */
export const fetchActiveSessions = async (): Promise<SessionListResponse> =>
  apiRequest<SessionListResponse>('/sessions/active')

/** One session with the meter samples taken during it. */
export const fetchSession = async (id: number): Promise<SessionDetailResponse> =>
  apiRequest<SessionDetailResponse>(`/sessions/${id}`)

/**
 * What the command endpoint answers with: an id, not an outcome.
 *
 * Typed here rather than taken from `@turing/shared`, whose `SendCommandInput`
 * does not yet name the two remote transaction actions. Move to the shared
 * types once it does.
 */
export interface CommandQueued {
  readonly commandId: number
}

const commandsPath = (identity: string): string =>
  `/chargers/${encodeURIComponent(identity)}/commands`

/** Ask a charger to begin a charge. Dispatched at once; nothing is gated. */
export const startCharge = async (
  identity: string,
  payload: { readonly idTag: string, readonly connectorId?: number }
): Promise<CommandQueued> =>
  apiPost<CommandQueued>(commandsPath(identity), { action: 'RemoteStartTransaction', payload })

/**
 * Ask a charger to end a charge.
 *
 * Answered 202 with a command id that is *waiting for a person*. Nothing has
 * reached the charger at this point, which is the whole reason the gate exists.
 */
export const stopCharge = async (
  identity: string,
  transactionId: number
): Promise<CommandQueued> =>
  apiPost<CommandQueued>(commandsPath(identity), {
    action: 'RemoteStopTransaction',
    payload: { transactionId },
  })

export const approveCommand = async (commandId: number): Promise<unknown> =>
  apiPost<unknown>(`/commands/${commandId}/approve`)

export const rejectCommand = async (commandId: number): Promise<unknown> =>
  apiPost<unknown>(`/commands/${commandId}/reject`)
