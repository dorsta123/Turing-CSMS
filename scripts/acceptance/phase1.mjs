/**
 * Phase 1 acceptance: a real charger, not one of ours.
 *
 * The unit tests use a fake charge point, because a fake is the only thing
 * that will misbehave on request. This run is the opposite check — that the
 * flow works against a charger built by someone else, which answers what it
 * answers and ignores what we assumed.
 *
 * The station is created at runtime over the simulator's UI WebSocket and
 * deleted again afterwards, with persistentConfiguration off, so nothing in
 * that repository is touched — not even a file it would otherwise write for
 * itself.
 *
 * Run it with the simulator started (`pnpm start` there) and this server on
 * the ports below:
 *
 *   API_PORT=3011 OCPP_PORT=9010 DATABASE_FILE=accept.db pnpm --filter @turing/server start
 *   node scripts/acceptance/phase1.mjs
 *
 * Node's own WebSocket, not `ws`: the simulator splits the subprotocol header
 * on comma-plus-space and `ws` joins with a bare comma, so with `ws` the
 * credential never reaches the UI server's authenticator at all.
 */

const API = process.env.API ?? 'http://127.0.0.1:3011'
const OCPP_URL = process.env.OCPP_URL ?? 'ws://localhost:9010/ocpp16'
const UI = process.env.UI ?? 'ws://localhost:8080'
// A new identity per run: the database is a real file and a charger that
// already exists is answered 409, correctly.
const IDENTITY = process.env.IDENTITY ?? `CS-ACC-${Date.now().toString(36)}`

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

const api = async (method, path, body) => {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: body == null ? {} : { 'content-type': 'application/json' },
    body: body == null ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: await response.json().catch(() => undefined) }
}

// 1. The CSMS is up.
await until('the CSMS API', async () => {
  try {
    return (await api('GET', '/api/health')).status === 200
  } catch {
    return false
  }
})
step('the CSMS is listening', true)

// 2. The operator creates the charger and gets its one key.
const created = await api('POST', '/api/chargers', { identity: IDENTITY, connectorCount: 1 })
step('the operator creates the charger', created.status === 201, `HTTP ${created.status}`)
const authKey = created.body?.authKey
step('the API issues an auth key, once', typeof authKey === 'string' && authKey.length > 10)

// 3. Ask the simulator to build that charger, at runtime.
// The padding is stripped: '=' is not a valid character in a subprotocol
// token, and the server re-pads before decoding.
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
step('the simulator UI accepts our credentials', true)

const uiCall = async (procedure, payload) => {
  const uuid = crypto.randomUUID()
  ui.send(JSON.stringify([uuid, procedure, payload]))
  return await until(`a reply to ${procedure}`, () => uiReplies.get(uuid) ?? false, 20_000)
}

const added = await uiCall('addChargingStations', {
  numberOfStations: 1,
  template: 'keba.station-template',
  options: {
    autoStart: true,
    baseName: IDENTITY,
    fixedName: true,
    // Off, so the simulator keeps no file for this station: its repository is
    // read-only for this exercise, gitignored config included.
    persistentConfiguration: false,
    supervisionPassword: authKey,
    supervisionUrls: OCPP_URL,
    supervisionUser: IDENTITY,
  },
})
step('the simulator builds the station', added?.status === 'success', JSON.stringify(added).slice(0, 200))

// 4. It connects, with the key the API issued, and says hello.
const online = await until('the charger to come online', async () => {
  const response = await api('GET', `/api/chargers/${IDENTITY}`)
  return response.body?.charger?.connectionStatus === 'Online' ? response.body : false
})
step('the charger authenticates and connects', true)

const booted = await until('the charger to boot', async () => {
  const response = await api('GET', `/api/chargers/${IDENTITY}`)
  return response.body?.charger?.vendor != null ? response.body : false
})
step(
  'its BootNotification is written down',
  booted.charger.vendor != null,
  `${booted.charger.vendor} ${booted.charger.model} fw ${booted.charger.firmwareVersion}`
)
step('it is still only Pending', booted.charger.registrationStatus === 'Pending')
step('it has not been configured', booted.charger.onboardedAt == null)

// 5. The operator approves it, and onboarding runs against a real charger.
const approved = await api('POST', `/api/chargers/${IDENTITY}/approve`)
step('approval starts a run on the spot', approved.body?.onboardingStarted === true,
  `HTTP ${approved.status}`)

const onboarded = await until('the charger to be onboarded', async () => {
  const response = await api('GET', `/api/chargers/${IDENTITY}`)
  return response.body?.charger?.registrationStatus === 'Accepted' ? response.body : false
}, 60_000)
step('the charger ends up Accepted', true, `onboarded at ${onboarded.charger.onboardedAt}`)
step(
  'its configuration was read and stored',
  onboarded.configKeys.length > 0,
  `${onboarded.configKeys.length} keys`
)

const heartbeat = onboarded.configKeys.find(k => k.key === 'HeartbeatInterval')
step('our heartbeat interval was written to it', heartbeat != null, JSON.stringify(heartbeat))

const statuses = onboarded.connectors.filter(c => c.status != null)
step('its connectors reported their status', statuses.length > 0,
  statuses.map(c => `${c.connectorNumber}:${c.status}`).join(' '))

// 6. And on its next boot it is told Accepted, which is what stops it asking.
const listed = await uiCall('listChargingStations', {})
const ours = (listed?.chargingStations ?? []).find(
  station => station.stationInfo?.chargingStationId === IDENTITY
)
step('the simulator still has our station', ours != null)

await uiCall('bootNotification', { hashIds: [ours?.stationInfo?.hashId] })
// Read it from the charger's own side: the simulator keeps the answer it was
// given, which is the only place our reply can be confirmed as received.
const afterReboot = await until('the charger to record its boot answer', async () => {
  const again = await uiCall('listChargingStations', {})
  const station = (again?.chargingStations ?? []).find(
    s => s.stationInfo?.chargingStationId === IDENTITY
  )
  return station?.bootNotificationResponse?.status === 'Accepted' ? station : false
}, 30_000).catch(() => undefined)
step(
  'its next BootNotification is answered Accepted',
  afterReboot != null,
  JSON.stringify(afterReboot?.bootNotificationResponse)
)
step(
  'and told its own heartbeat interval, not a retry delay',
  afterReboot?.bootNotificationResponse?.interval === 300,
  `interval ${afterReboot?.bootNotificationResponse?.interval}`
)

// Leave the simulator as we found it: the station was created at runtime and
// is removed the same way.
const removed = await uiCall('deleteChargingStations', {
  deleteConfiguration: true,
  hashIds: [ours?.stationInfo?.hashId],
})
step('the station is removed again', removed?.status === 'success')

ui.close()

const failed = steps.filter(s => !s.ok)
console.log(`\n${steps.length - failed.length}/${steps.length} acceptance steps passed`)
console.log(`identity used: ${IDENTITY}`)
for (const f of failed) console.log(`  !! ${f.name} ${f.detail}`)
process.exit(failed.length === 0 ? 0 : 1)
