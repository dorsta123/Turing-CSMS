import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQueryClient,
  useQuery,
} from '@tanstack/react-query'
import type { Settings } from '@turing/shared'

import { fetchSettings, updateSettings } from '../api/settings.js'
import { queryKeys } from './keys.js'

export const useSettings = (): UseQueryResult<Settings> =>
  useQuery({ queryKey: queryKeys.settings, queryFn: fetchSettings })

/**
 * Change a setting.
 *
 * The response is the server's whole settings object, read back rather than
 * echoed, so it is written over the cache entry instead of merged into it.
 */
export const useUpdateSettings = (): UseMutationResult<Settings, Error, Partial<Settings>> => {
  const client = useQueryClient()
  return useMutation({
    mutationFn: updateSettings,
    onSuccess: settings => client.setQueryData(queryKeys.settings, settings),
  })
}
