import * as idTagRepo from '../db/repo/id-tags.js'
import * as meterValueRepo from '../db/repo/meter-values.js'
import * as transactionRepo from '../db/repo/transactions.js'
import { authorizeHandler } from '../ocpp/handler-authorize.js'
import { heartbeatHandler } from '../ocpp/handler-heartbeat.js'
import { meterValuesHandler } from '../ocpp/handler-meter-values.js'
import { startTransactionHandler } from '../ocpp/handler-start-transaction.js'
import { stopTransactionHandler } from '../ocpp/handler-stop-transaction.js'
import type { HandlerTable } from '../ocpp/handlers.js'
import { type BootOptions, registryBootHandler } from './boot.js'
import { type StatusOptions, registryStatusHandler } from './status.js'

export interface RegistryHandlerOptions extends BootOptions, StatusOptions {}

/**
 * Every action we answer for real, backed by the registry.
 *
 * Heartbeat is unchanged and still the pure one from 0.5: its whole answer is
 * the current time, and the only state it needs — last_seen_at — is already
 * written for every inbound frame, not just this one. Wrapping it would mean
 * writing the same row twice per heartbeat for no gain.
 */
export const registryHandlers = (options: RegistryHandlerOptions): HandlerTable =>
  new Map([
    ['BootNotification', registryBootHandler(options)],
    ['Heartbeat', heartbeatHandler({ now: options.now })],
    ['StatusNotification', registryStatusHandler(options)],
    [
      'MeterValues',
      meterValuesHandler({
        meter: meterValueRepo.readingsPort(options.db),
        // A reading naming a transaction is the backstop proof that the charge
        // the charger announced is real — see TRANSACTION_STATUSES. The faster
        // proof is a `Charging` StatusNotification, handled alongside.
        onChargeProven: ocppTransactionId => {
          transactionRepo.confirmTransaction(options.db, ocppTransactionId)
        },
      }),
    ],
    [
      'Authorize',
      authorizeHandler({
        idTags: { findIdTag: idTag => idTagRepo.findIdTag(options.db, idTag) },
      }),
    ],
    [
      'StartTransaction',
      startTransactionHandler({ transactions: transactionRepo.startPort(options.db) }),
    ],
    [
      'StopTransaction',
      stopTransactionHandler({ transactions: transactionRepo.stopPort(options.db) }),
    ],
  ])
