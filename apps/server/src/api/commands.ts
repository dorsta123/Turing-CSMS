import {
  approveCommandSchema,
  type CommandQueuedResponse,
  type CommandResponse,
  type Problem,
  sendCommandSchema,
} from '@turing/shared'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { needsApproval } from '../commands/approval.js'
import { applyCommandEffects } from '../commands/effects.js'
import { refusalToStart, refusalToStartAnywhere } from '../commands/start-gate.js'
import { commandRepo, connectorRepo } from '../db/repo/index.js'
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

      // Checked before anything is written down. A charge point asked to start
      // on a connector that already holds a session answers Accepted, announces
      // a StartTransaction, and then abandons it with no frame in which to say
      // so — leaving a row that reads Active for ever. The connector's own
      // report is the only evidence we have, and this is the moment it is worth
      // something.
      if (command.action === 'RemoteStartTransaction') {
        const connectors = connectorRepo.listConnectors(db, found.charger.id)
        const refusal =
          command.payload.connectorId == null
            ? refusalToStartAnywhere(connectors)
            : refusalToStart(connectors, command.payload.connectorId)
        if (refusal != null) return conflict(reply, refusal)
      }

      // A command whose consequence is felt by whoever is charging waits for a
      // person. The row is written now, so the id answered here is the one they
      // follow to the outcome, whatever a human decides about it.
      if (needsApproval(command.action, command.payload)) {
        const proposedId = commandRepo.proposeCommand(db, {
          chargerId: found.charger.id,
          action: command.action,
          requestPayload: command.payload,
          ocppTransactionId:
            typeof (command.payload as { transactionId?: unknown }).transactionId === 'number'
              ? ((command.payload as { transactionId: number }).transactionId)
              : undefined,
          at: deps.now?.(),
        })
        void reply.code(202)
        return { commandId: proposedId }
      }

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

  /**
   * Refuse a proposed command.
   *
   * Terminal, and nothing is sent: a refusal that still reached the charger
   * would make the gate theatre. The row stays, because "somebody said no" is
   * part of a charger's history and the most interesting part of it.
   */
  app.post('/api/commands/:id/reject', (request, reply): CommandResponse | Problem => {
    const parsed = commandIdSchema.safeParse((request.params as { id?: unknown }).id)
    if (!parsed.success) return badRequest(reply, parsed.error, 'that is not a command id')

    const existing = commandRepo.findCommand(db, parsed.data)
    if (existing == null) return notFound(reply, `no command ${parsed.data}`)

    if (!commandRepo.rejectCommand(db, parsed.data, { at: deps.now?.() })) {
      return conflict(
        reply,
        `command ${parsed.data} is ${existing.status}, so there is nothing to refuse`
      )
    }

    const command = commandRepo.findCommand(db, parsed.data)
    if (command == null) throw new Error(`command ${parsed.data} vanished as it was refused`)
    return { command }
  })

  /**
   * Agree to a proposed command, and send it.
   *
   * The dispatch adopts the row that was proposed rather than opening its own,
   * so the id answered at propose time carries all the way to the outcome.
   *
   * A charger that has disconnected since the proposal leaves the command
   * `PendingApproval` rather than spending it: the decision a person made is
   * still good when the charger comes back, and throwing it away because of a
   * reconnect would mean asking them the same question twice.
   */
  app.post('/api/commands/:id/approve', (request, reply): CommandResponse | Problem => {
    const parsedId = commandIdSchema.safeParse((request.params as { id?: unknown }).id)
    if (!parsedId.success) return badRequest(reply, parsedId.error, 'that is not a command id')

    const parsedBody = approveCommandSchema.safeParse(request.body ?? {})
    if (!parsedBody.success) {
      return badRequest(reply, parsedBody.error, 'that is not a usable approval')
    }

    const existing = commandRepo.findCommand(db, parsedId.data)
    if (existing == null) return notFound(reply, `no command ${parsedId.data}`)
    if (existing.status !== 'PendingApproval') {
      return conflict(
        reply,
        `command ${parsedId.data} is ${existing.status}, so there is nothing to approve`
      )
    }

    const run = deps.commandRunnerFor?.(existing.chargerId)
    if (run == null) {
      return conflict(reply, 'that charger is not connected, so the command cannot be sent yet')
    }

    if (!commandRepo.approveCommand(db, parsedId.data, {
      by: parsedBody.data.approvedBy,
      at: deps.now?.(),
    })) {
      // Lost a race with another approval or refusal of the same command.
      return conflict(reply, `command ${parsedId.data} was already decided`)
    }

    const payload = JSON.parse(existing.requestPayload) as Record<string, unknown>
    // Not awaited, for the same reason the POST above is not: the charger has
    // thirty seconds to answer and the person approving should not wait for it.
    run(existing.action, payload, { adoptCommandId: parsedId.data })
      .catch((cause: unknown) => {
        request.log.error(
          { err: cause, action: existing.action },
          'approved command failed inside the CSMS'
        )
      })

    const command = commandRepo.findCommand(db, parsedId.data)
    if (command == null) throw new Error(`command ${parsedId.data} vanished as it was approved`)
    return { command }
  })
}
