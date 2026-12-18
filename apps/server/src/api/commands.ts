import {
  type CommandQueuedResponse,
  type CommandResponse,
  type Problem,
  sendCommandSchema,
} from '@turing/shared'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { applyCommandEffects } from '../commands/effects.js'
import { commandRepo } from '../db/repo/index.js'
import { type ApiDeps, lookupCharger } from './deps.js'
import { badRequest, conflict, notFound } from './problem.js'

const commandIdSchema = z.coerce.number().int().positive()

/**
 * Sending a charger a command, and reading back what became of it (§7).
 *
 * POST answers 202 with the command's id and does not wait for the charger:
 * blocking an HTTP request on a charger that may take thirty seconds to answer,
 * or never answer, is how these tools end up feeling broken. The outcome is
 * published as `command.resolved`, and GET returns the whole record, the
 * charger's response included.
 */
export const commandRoutes = (deps: ApiDeps) => async (app: FastifyInstance): Promise<void> => {
  const { db } = deps

  app.post(
    '/api/chargers/:identity/commands',
    (request, reply): CommandQueuedResponse | Problem => {
      const found = lookupCharger(db, reply, (request.params as { identity?: unknown }).identity)
      if (!found.ok) return found.problem

      const parsed = sendCommandSchema.safeParse(request.body ?? {})
      if (!parsed.success) {
        return badRequest(reply, parsed.error, 'that command cannot be sent as described')
      }

      // Refused rather than queued for later: a command that waits for a
      // charger to reconnect would fire at a moment nobody chose.
      const run = deps.commandRunnerFor?.(found.charger.id)
      if (run == null) {
        return conflict(reply, `'${found.charger.identity}' is not connected`)
      }

      const command = parsed.data
      let commandId: number | undefined
      // Not awaited: the runner never rejects for anything the charger does,
      // so a rejection here is ours — a row that could not be written — and
      // is logged rather than left unhandled.
      run(command.action, command.payload, { onQueued: id => { commandId = id } })
        .then(result => {
          applyCommandEffects(
            { db, now: deps.now, announceCharger: deps.announceCharger },
            found.charger.id,
            command,
            result
          )
        })
        .catch((cause: unknown) => {
          request.log.error({ err: cause, action: command.action }, 'command failed inside the CSMS')
        })

      // onQueued runs before the runner's first await, so the id is set by now.
      // Should that ever stop being true, fail loudly rather than answer 202
      // with nothing a client could follow.
      if (commandId == null) throw new Error('the command was not queued')

      void reply.code(202)
      return { commandId }
    }
  )

  app.get('/api/commands/:id', (request, reply): CommandResponse | Problem => {
    const parsed = commandIdSchema.safeParse((request.params as { id?: unknown }).id)
    if (!parsed.success) return badRequest(reply, parsed.error, 'that is not a command id')

    const command = commandRepo.findCommand(db, parsed.data)
    if (command == null) return notFound(reply, `no command ${parsed.data}`)
    return { command }
  })
}
