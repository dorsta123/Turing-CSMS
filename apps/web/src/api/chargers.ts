import type {
  ApprovalResponse,
  ChargerDetailResponse,
  ChargerListResponse,
  ChargerWithKeyResponse,
  CreateChargerInput,
  RejectionResponse,
} from '@turing/shared'

import { apiPost, apiRequest } from './request.js'

/**
 * The charger endpoints, one function each.
 *
 * Nothing here knows about React. They are plain promises so that a test can
 * call one against a stubbed fetch, and so that the caching policy lives in
 * one place — the query layer — rather than being spread across the calls.
 *
 * An identity is percent-encoded on its way into the path even though the
 * pattern that validates it excludes every character that would need it: the
 * encoding costs nothing, and it is what stops a future widening of that
 * pattern from turning into a path-traversal bug here.
 */
const pathFor = (identity: string): string => `/chargers/${encodeURIComponent(identity)}`

export const fetchChargers = async (): Promise<ChargerListResponse> =>
  apiRequest<ChargerListResponse>('/chargers')

export const fetchCharger = async (identity: string): Promise<ChargerDetailResponse> =>
  apiRequest<ChargerDetailResponse>(pathFor(identity))

export const createCharger = async (
  input: CreateChargerInput
): Promise<ChargerWithKeyResponse> => apiPost<ChargerWithKeyResponse>('/chargers', input)

export const approveCharger = async (identity: string): Promise<ApprovalResponse> =>
  apiPost<ApprovalResponse>(`${pathFor(identity)}/approve`)

export const rejectCharger = async (identity: string): Promise<RejectionResponse> =>
  apiPost<RejectionResponse>(`${pathFor(identity)}/reject`)

/**
 * Ask for a new auth key.
 *
 * The old one stops working the moment this returns, before the charger has
 * been told the new one — so the UI that calls this has to show the key and
 * say as much.
 */
export const reissueAuthKey = async (identity: string): Promise<ChargerWithKeyResponse> =>
  apiPost<ChargerWithKeyResponse>(`${pathFor(identity)}/auth-key`)
