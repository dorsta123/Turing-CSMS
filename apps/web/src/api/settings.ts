import type { Settings } from '@turing/shared'

import { apiPatch, apiRequest } from './request.js'

export const fetchSettings = async (): Promise<Settings> => apiRequest<Settings>('/settings')

/**
 * Change some settings and read back what the server now believes.
 *
 * A partial body, matching the PATCH route: naming only what changes means a
 * client built before a setting existed cannot reset it by omission.
 */
export const updateSettings = async (changes: Partial<Settings>): Promise<Settings> =>
  apiPatch<Settings>('/settings', changes)
