import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQueryClient,
  useQuery,
} from '@tanstack/react-query'
import type {
  ApprovalResponse,
  ChargerDetailResponse,
  ChargerListResponse,
  ChargerWithKeyResponse,
  CreateChargerInput,
  RejectionResponse,
} from '@turing/shared'

import * as api from '../api/chargers.js'
import { putCharger } from './cache.js'
import { queryKeys } from './keys.js'

export const useChargers = (): UseQueryResult<ChargerListResponse> =>
  useQuery({ queryKey: queryKeys.chargerList, queryFn: api.fetchChargers })

/**
 * One charger, with its connectors and configuration.
 *
 * Disabled when the identity is absent, which is what a route renders with
 * before its parameter is known — an enabled query would fetch `/chargers/`.
 */
export const useCharger = (identity: string | undefined): UseQueryResult<ChargerDetailResponse> =>
  useQuery({
    queryKey: queryKeys.charger(identity ?? ''),
    queryFn: async () => api.fetchCharger(identity ?? ''),
    enabled: identity != null && identity !== '',
  })

export const useCreateCharger = (): UseMutationResult<
  ChargerWithKeyResponse,
  Error,
  CreateChargerInput
> => {
  const client = useQueryClient()
  return useMutation({
    mutationFn: api.createCharger,
    // The server announces the new charger on the event stream too, so this
    // write is a race the UI wins: the tab that asked should not have to wait
    // for its own event to come back before it can show the key.
    onSuccess: created => putCharger(client, created.charger),
  })
}

export const useApproveCharger = (): UseMutationResult<ApprovalResponse, Error, string> => {
  const client = useQueryClient()
  return useMutation({
    mutationFn: api.approveCharger,
    onSuccess: result => putCharger(client, result.charger),
  })
}

export const useRejectCharger = (): UseMutationResult<RejectionResponse, Error, string> => {
  const client = useQueryClient()
  return useMutation({
    mutationFn: api.rejectCharger,
    onSuccess: result => putCharger(client, result.charger),
  })
}

/**
 * Ask for a new auth key.
 *
 * No cache write for the key itself: it is returned once and never stored, so
 * it belongs to whatever showed it and nowhere else.
 */
export const useReissueAuthKey = (): UseMutationResult<ChargerWithKeyResponse, Error, string> => {
  const client = useQueryClient()
  return useMutation({
    mutationFn: api.reissueAuthKey,
    onSuccess: result => putCharger(client, result.charger),
  })
}
