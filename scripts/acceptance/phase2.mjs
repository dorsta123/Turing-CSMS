/**
 * Phase 2 acceptance: the browser's own code, against a charger we did not write.
 *
 * Phase 1 proved the server's flow over HTTP. This proves the layer the screens
 * are built on — and it does so by importing that layer rather than
 * reimplementing it: the API client, the event stream, the cache writers and the
 * frame-log reducer are the same modules the bundle ships. A script that spoke
 * to the API in its own words would be testing a second client that happens to
 * resemble the real one.
 *
 * What it cannot do is render. There is no browser here, so layout, paint and
 * React itself are out of scope — those are covered by 231 jsdom tests. What is
 * covered here, and nowhere else, is the whole chain end to end: a real charger
 * from the SAP simulator, a real OCPP session, a real SSE stream, and the real
 * cache folding that keeps a screen true without polling.
 *
 * Run it with the simulator started (`pnpm start` there) and this server on the
 * ports below:
 *
 *   API_PORT=3011 OCPP_PORT=9010 DATABASE_FILE=accept.db pnpm --filter @turing/server start
 *   node --import tsx --experimental-eventsource scripts/acceptance/phase2.mjs
 *
 * `--experimental-eventsource` because the app opens an EventSource and Node
 * keeps that global behind a flag; `--import tsx` because the modules under test
 * are TypeScript. Node's own WebSocket for the simulator's UI, for the reason
 * phase1.mjs gives.
 */

import {
  approveCharger,
  createCharger,
  fetchCharger,
  fetchChargers,
  reissueAuthKey,
} from '../../apps/web/src/api/chargers.ts'
import { appendEvent, emptyLog } from '../../apps/web/src/charger/frames.ts'
import { createQueryClient } from '../../apps/web/src/query/client.ts'
import { applyEvent } from '../../apps/web/src/events/apply.ts'
import { openEventStream } from '../../apps/web/src/events/stream.ts'
import { toFleetRows } from '../../apps/web/src/fleet/rows.ts'
import { queryKeys } from '../../apps/web/src/query/keys.ts'

const ORIGIN = process.env.API ?? 'http://127.0.0.1:3011'
const OCPP_URL = process.env.OCPP_URL ?? 'ws://localhost:9010/ocpp16'
const UI = process.env.UI ?? 'ws://localhost:8080'
const IDENTITY = process.env.IDENTITY ?? `CS-WEB-${Date.now().toString(36)}`

if (typeof EventSource !== 'function') {
  console.error('No EventSource. Run with --experimental-eventsource.')
  process.exit(2)
}

/**
 * The app asks for `/api/...`, because in a browser that is the same origin.
 * Here it is not, so the origin is put back on before the request goes out —
 * which is exactly what Vite's dev proxy does for the real app.
 */
const browserFetch = globalThis.fetch
globalThis.fetch = (input, init) =>
  browserFetch(typeof input === 'string' && input.startsWith('/') ? `${ORIGIN}${input}` : input, init)

const steps = []
const step = (name, ok, detail = '') => {
  steps.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const until = async (label, predicate, timeoutMs = 30_000) => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await predicate()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await sleep(250)
  }
}

// ---------------------------------------------------------------- the stream

// Everything the stream delivers, kept so the run can assert on what arrived
// and in what order — the browser keeps only what its screens need.
const received = []
// The app's own client, with the app's own retry policy — and reached through
// the app, because @tanstack/react-query is a dependency of apps/web and not of
// this directory.
const client = createQueryClient()
let log = emptyLog()
let status = 'connecting'

const stop = openEventStream({
  url: '/api/events',
  open: url => new EventSource(`${ORIGIN}${url}`),
  onStatus: next => {
    status = next
  },
  onEvent: event => {
    received.push(event)
    // The same two calls the provider makes, in the same order.
    applyEvent(client, event)
    log = appendEvent(log, IDENTITY, event)
  },
  onUnreadable: data => {
    step('a frame arrived that was not an event', false, data.slice(0, 80))
  },
})

const sawEvent = async (label, predicate, timeoutMs = 30_000) =>
  until(label, () => received.find(predicate) ?? false, timeoutMs)

const fleetRow = () =>
  toFleetRows(client.getQueryData(queryKeys.chargerList)).find(
    row => row.charger.identity === IDENTITY
  )

await until('the CSMS API', async () => {
  try {
    return (await browserFetch(`${ORIGIN}/api/health`)).ok
  } catch {
    return false
  }
})
step('the CSMS is listening', true)

await until('the stream to open', () => status === 'open')
step('the browser opens the event stream', true, `status ${status}`)

// ------------------------------------------------------- creating a charger

const created = await createCharger({ identity: IDENTITY, connectorCount: 2, heartbeatIntervalS: 300 })
step(
  'the create-charger flow issues a key, once',
  typeof created.authKey === 'string' && created.authKey.length > 10,
  created.websocketUrl
)

const announced = await sawEvent(
  'the new charger to be announced',
  event => event.type === 'charger.updated' && event.charger.identity === IDENTITY
)
step('the server announces it to every open tab', announced.charger.registrationStatus === 'Pending')

// The fleet screen's own data path: fetch, then group connectors onto rows.
client.setQueryData(queryKeys.chargerList, await fetchChargers())
step(
  'the fleet shows it with the sockets we asked for',
  fleetRow()?.connectors.length === 2,
  `connectors ${fleetRow()?.connectors.map(c => c.connectorNumber).join(',')}`
)
step(
  'and not connector 0, which is the charge point',
  fleetRow()?.connectors.every(c => c.connectorNumber !== 0) === true
)
step('it has never been seen', fleetRow()?.charger.connectionStatus === 'NeverSeen')

// --------------------------------------------- a real charger, from the SAP simulator

const credential = Buffer.from('admin:admin').toString('base64').replace(/=+$/, '')
const ui = new WebSocket(UI, ['ui0.0.1', credential])
const uiReplies = new Map()
await new Promise((resolve, reject) => {
  ui.addEventListener('open', () => resolve())
  ui.addEventListener('error', () => reject(new Error('the UI server refused the handshake')))
})
ui.addEventListener('message', event => {
  const [uuid, payload] = JSON.parse(event.data.toString())
  uiReplies.set(uuid, payload)
})

const uiCall = async (procedure, payload, timeoutMs = 20_000) => {
  const uuid = crypto.randomUUID()
  ui.send(JSON.stringify([uuid, procedure, payload]))
  return await until(`a reply to ${procedure}`, () => uiReplies.get(uuid) ?? false, timeoutMs)
}

const added = await uiCall('addChargingStations', {
  numberOfStations: 1,
  template: 'keba.station-template',
  options: {
    autoStart: true,
    baseName: IDENTITY,
    fixedName: true,
    // Off, so the simulator writes no file for this station: that repository
    // is read-only for this exercise, gitignored config included.
    persistentConfiguration: false,
    supervisionPassword: created.authKey,
    supervisionUrls: OCPP_URL,
    supervisionUser: IDENTITY,
  },
})
step(
  'the simulator builds a station with that key',
  added?.status === 'success',
  JSON.stringify(added).slice(0, 300)
)

// ------------------------------------------------- what the browser learns, live

await sawEvent(
  'the charger to connect',
  event => event.type === 'charger.connected' && event.identity === IDENTITY
)
step('the browser is told the charger connected', true)

await until(
  'the fleet row to turn Online',
  () => fleetRow()?.charger.connectionStatus === 'Online'
)
// The strongest claim of this phase: no refetch happened between the fetch
// above and this assertion, so the row changed from the stream alone.
step('the fleet row follows it, with nothing refetched', true)

const boot = await sawEvent(
  'the BootNotification frame',
  event => event.type === 'ocpp.message' && event.identity === IDENTITY && event.action === 'BootNotification'
)
step('its BootNotification shows up in the live log', boot.direction === 'in', boot.raw.slice(0, 90))
step(
  'the log keeps this charger’s frames and no others',
  log.entries.length > 0 &&
    log.entries.every(entry => entry.kind !== 'frame' || entry.event.identity === IDENTITY),
  `${log.entries.length} lines`
)

await until(
  'the charger to be recorded as Pending with a vendor',
  () => fleetRow()?.charger.vendor != null
)
step(
  'what it says it is reaches the fleet',
  true,
  `${fleetRow()?.charger.vendor} ${fleetRow()?.charger.model}`
)
step('it is still only Pending', fleetRow()?.charger.registrationStatus === 'Pending')

// ------------------------------------------------------------------ approving

const approval = await approveCharger(IDENTITY)
step('approving starts configuration on the spot', approval.onboardingStarted === true)

await until(
  'the charger to end up Accepted',
  () => fleetRow()?.charger.registrationStatus === 'Accepted',
  60_000
)
step('the fleet row ends up Accepted, from the stream', true)

const statusEvent = await sawEvent(
  'a connector status report',
  event => event.type === 'connector.status_changed' && event.identity === IDENTITY,
  60_000
)
step(
  'a connector reports its status to the browser',
  typeof statusEvent.status === 'string',
  `connector ${statusEvent.connectorNumber}: ${statusEvent.status}`
)

const resolved = received.filter(event => event.type === 'command.resolved')
step('the calls we made to it are reported as resolved', resolved.length > 0, `${resolved.length} commands`)

// The charger screen's own data path.
const detail = await fetchCharger(IDENTITY)
step('the charger screen has connectors to draw', detail.connectors.length > 0, `${detail.connectors.length} rows`)
step('and the configuration we read from it', detail.configKeys.length > 0, `${detail.configKeys.length} keys`)
step(
  'including the heartbeat interval we wrote',
  detail.configKeys.some(key => key.key === 'HeartbeatInterval'),
  JSON.stringify(detail.configKeys.find(key => key.key === 'HeartbeatInterval'))
)

// --------------------------------------------------------- re-issuing the key

// Last, deliberately: this is the one action that takes the charger offline,
// because the key it is holding stops working the moment the new one exists.
const reissued = await reissueAuthKey(IDENTITY)
step(
  'a new key can be issued, and differs from the first',
  typeof reissued.authKey === 'string' && reissued.authKey !== created.authKey
)
step('the charger survives in the fleet meanwhile', fleetRow() != null)

// ------------------------------------------------------------------- cleanup

const listed = await uiCall('listChargingStations', {})
const ours = (listed?.chargingStations ?? []).find(
  station => station.stationInfo?.chargingStationId === IDENTITY
)
if (ours != null) {
  // Generous: deleting a station tears down its worker, and the simulator
  // answers only once that has finished. It is slower than any other call here
  // and a timeout would leave the station behind, which is the one outcome
  // this run must not have.
  const removed = await uiCall(
    'deleteChargingStations',
    { deleteConfiguration: true, hashIds: [ours.stationInfo.hashId] },
    60_000
  ).catch(() => undefined)

  // Confirmed by looking, not by the reply: what matters is that the
  // simulator is as we found it.
  const after = await uiCall('listChargingStations', {})
  const stillThere = (after?.chargingStations ?? []).some(
    station => station.stationInfo?.chargingStationId === IDENTITY
  )
  step('the station is removed again', !stillThere, removed?.status ?? 'no reply, checked by hand')
}
ui.close()
stop()

const failed = steps.filter(s => !s.ok)
console.log(`\n${steps.length - failed.length}/${steps.length} acceptance steps passed`)
console.log(`identity used: ${IDENTITY}`)
console.log(`events received: ${received.length}, of which frames: ${received.filter(e => e.type === 'ocpp.message').length}`)
for (const f of failed) console.log(`  !! ${f.name} ${f.detail}`)
process.exit(failed.length === 0 ? 0 : 1)
