import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'

import * as api from '../api/sessions.js'
import type { CommandQueued } from '../api/sessions.js'
import type { SessionListResponse } from '../sessions/records.js'
import { queryKeys } from './keys.js'

export const useSessions = (): UseQueryResult<SessionListResponse> =>
  useQuery({ queryKey: queryKeys.sessionList, queryFn: api.fetchSessions })

export interface StartChargeInput {
  readonly identity: string
  readonly idTag: string
  readonly connectorId?: number
}

/**
 * Ask a charger to start a charge.
 *
 * The session list is not invalidated on success. A charge beginning is the
 * charger's own StartTransaction arriving, not this request being accepted, so
 * refetching now would show the same list and imply we had checked.
 */
export const useStartCharge = (): UseMutationResult<CommandQueued, Error, StartChargeInput> =>
  useMutation({
    mutationFn: async ({ identity, idTag, connectorId }) =>
      api.startCharge(identity, { idTag, connectorId }),
  })

export interface StopChargeInput {
  readonly identity: string
  readonly transactionId: number
}

/**
 * Ask for a charge to be stopped, which queues it for a person to approve.
 *
 * Nothing has reached the charger when this resolves.
 */
export const useStopCharge = (): UseMutationResult<CommandQueued, Error, StopChargeInput> =>
  useMutation({
    mutationFn: async ({ identity, transactionId }) => api.stopCharge(identity, transactionId),
  })

/**
 * Approve or reject a command that is waiting.
 *
 * Approving dispatches it, so the sessions are refetched: the charger may act
 * on it immediately and the list is what shows that.
 */
export const useApproveCommand = (): UseMutationResult<unknown, Error, number> => {
  const client = useQueryClient()
  return useMutation({
    mutationFn: api.approveCommand,
    onSuccess: () => void client.invalidateQueries({ queryKey: queryKeys.sessions }),
  })
}

export const useRejectCommand = (): UseMutationResult<unknown, Error, number> =>
  useMutation({ mutationFn: api.rejectCommand })
