import type { CommandQueuedResponse, CommandResponse, SendCommandInput } from '@turing/shared'

import { apiPost, apiRequest } from './request.js'

/** Queue a command. Answers with its id at once; the charger answers later. */
export const sendCommand = async (
  identity: string,
  input: SendCommandInput
): Promise<CommandQueuedResponse> =>
  apiPost<CommandQueuedResponse>(`/chargers/${encodeURIComponent(identity)}/commands`, input)

/** A command as recorded, the charger's response included once it has one. */
export const fetchCommand = async (commandId: number): Promise<CommandResponse> =>
  apiRequest<CommandResponse>(`/commands/${commandId}`)
