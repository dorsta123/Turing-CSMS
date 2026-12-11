# Turing-CSMS — Build Plan

An interactive Charging Station Management System (CSMS / OCPP Central System).

**Goal:** a single operator can, from a browser, create a charger, onboard it, attach a
tariff, and drive it with remote commands — watching every OCPP frame as it happens.

This document is the build plan. It is expected to change as the project progresses.
See [README.md](./README.md) for what the project is and how to run it.

---

## 1. Scope

### In scope

| Capability | What it means concretely |
| --- | --- |
| **Create a charger** | Register a charger in the CSMS *before* it connects. Produces an identity and a connection URL to configure on the charger. |
| **Onboard it** | The charger connects over OCPP, is authenticated, is configured by the CSMS, and is moved to `Accepted` — manually or automatically. |
| **Attach a tariff** | Define pricing (energy, time, session, idle) and bind it to a charger. Cost is computed per completed transaction. |
| **Run remote commands** | Send any CSMS→charger OCPP call from the UI and see the result, including failures and timeouts. |
| **Observe** | A live event feed and a persisted, searchable log of every OCPP message in both directions. |

### Out of scope (deliberately)

- Payments, invoicing, tax. Cost is **calculated and displayed**, never charged.
- OCPI / roaming / e-MSP integration.
- Multi-tenancy, user accounts, RBAC. Single-operator tool.
- Advanced smart charging (load balancing across a site, dynamic profiles).
- High availability, clustering, horizontal scale.

### Non-goal worth stating

This is not a product. It is a tool for understanding and exercising OCPP. Prefer
clarity over cleverness everywhere, and prefer showing the raw protocol over hiding it.

---

## 2. Protocol baseline

**Start with OCPP 1.6-J** (JSON over WebSocket). Reasons:

- Overwhelmingly what real chargers in the field speak.
- The SAP simulator we already have speaks it well, giving us a free test fleet.
- Smaller surface than 2.0.1, so we reach a working end-to-end loop sooner.

Design the message layer so 2.0.1 can be added later (see §9), but do not build for it now.

### Framing

OCPP-J is a WebSocket subprotocol named `ocpp1.6`. Every frame is a JSON array.

| Kind | Id | Shape |
| --- | --- | --- |
| CALL | `2` | `[2, "<msgId>", "<Action>", {payload}]` |
| CALLRESULT | `3` | `[3, "<msgId>", {payload}]` |
| CALLERROR | `4` | `[4, "<msgId>", "<ErrorCode>", "<description>", {details}]` |

`<msgId>` is chosen by the sender and echoed by the responder. **Both sides** can
initiate calls, so both sides need a pending-request registry (§6.4).

The charger connects to a URL ending in its own identity:

```
ws://<host>:<port>/ocpp16/<chargePointIdentity>
```

`connectorId` `0` always means *the charge point itself*, not a physical connector.

### Messages we must handle

**Charger → CSMS** (we respond):
`BootNotification`, `Heartbeat`, `StatusNotification`, `Authorize`,
`StartTransaction`, `StopTransaction`, `MeterValues`,
`DataTransfer`, `DiagnosticsStatusNotification`, `FirmwareStatusNotification`

**CSMS → Charger** (we initiate):
`RemoteStartTransaction`, `RemoteStopTransaction`, `Reset`, `UnlockConnector`,
`ChangeAvailability`, `GetConfiguration`, `ChangeConfiguration`, `ClearCache`,
`TriggerMessage`, `ReserveNow`, `CancelReservation`,
`SetChargingProfile`, `ClearChargingProfile`

Anything we do not implement must return a `NotImplemented` CALLERROR rather than
silently dropping the frame. A dropped frame makes a charger hang for its full timeout.

---

## 3. Architecture

Four parts in one repo, one process in development.

```
┌──────────────┐   OCPP 1.6-J over ws    ┌───────────────────────────────┐
│   Charger    │ ──────────────────────> │  OCPP Gateway                 │
│  (or SAP     │ <────────────────────── │  - connection + auth          │
│  simulator)  │                         │  - framing, msgId correlation │
└──────────────┘                         │  - per-charger send queue     │
                                         └──────────────┬────────────────┘
                                                        │ domain events
                                                        v
                                         ┌───────────────────────────────┐
                                         │  Core                         │
                                         │  - charger + connector state  │
                                         │  - transactions               │
                                         │  - authorization (id tags)    │
                                         │  - tariffs + cost engine      │
                                         │  - command dispatch           │
                                         └──────────────┬────────────────┘
                                                        │
                        ┌───────────────────────────────┴──────────────┐
                        v                                              v
            ┌───────────────────────┐                     ┌────────────────────────┐
            │  SQLite (persistence) │                     │  Operator API          │
            └───────────────────────┘                     │  - REST (commands/CRUD)│
                                                          │  - WS /events (live)   │
                                                          └────────────┬───────────┘
                                                                       v
                                                          ┌────────────────────────┐
                                                          │  Web UI (React)        │
                                                          └────────────────────────┘
```

**The gateway must not contain business logic.** It owns sockets, framing, and
correlation. It hands the Core validated, typed messages and gets back responses.
This separation is what makes the thing testable without a real charger.

### Stack

TypeScript end to end, in a pnpm workspace. Two processes' worth of concerns in one
Node process, two apps, one shared package.

| Concern | Choice |
| --- | --- |
| Language / runtime | TypeScript 5.x on Node 22 LTS |
| Monorepo | pnpm workspaces (no Turborepo — three packages does not need it) |
| HTTP server | **Fastify** |
| OCPP transport | **`ws`** (`noServer: true`) on its own listener |
| OCPP wire validation | **Ajv** against the **official OCPP 1.6 JSON Schemas** |
| Internal validation | **Zod** (API DTOs, events, config) |
| Live push to UI | **SSE** (`EventSource`) — a second WebSocket is not needed here |
| Database | **SQLite** in WAL mode via `better-sqlite3` |
| Data layer | **Drizzle ORM** + `drizzle-kit` migrations |
| Logging | **pino** (Fastify's native logger) |
| UI build | **React 19 + Vite + TypeScript** |
| Components | **Tailwind + shadcn/ui** (Radix primitives) |
| Server state | **TanStack Query** |
| Big lists | **TanStack Virtual** (frame log) + **TanStack Table** (fleet, sessions) |
| Charts | **Recharts** |
| Tests | **Vitest** + Fastify `.inject()` + a scripted fake charge point |

#### The three decisions that matter

**1. Do not hand-write the OCPP schemas. Use the official ones.**

OCPP 1.6 ships official JSON Schema files for every message — and we already have a copy,
in the SAP simulator at `src/assets/json-schemas/ocpp/1.6/`. Hand-transcribing ~30 message
definitions into Zod means ~30 chances to get a `maxLength` or an enum member wrong, and
those bugs surface as a charger mysteriously failing to onboard months later.

So: **Ajv validates the wire against the official schemas**, unmodified and vendored as
the source of truth. TypeScript types are generated from them at build time
(`json-schema-to-typescript`). Zod is used only for things OCPP does not define — our REST
DTOs, our SSE event union, our config.

This also pays off twice, because the command panel's forms can be rendered from the same
JSON Schema the server validates with (§8), so a form and its validation cannot drift.

**2. Fastify, not NestJS.**

Nest's DI container, decorators and module system earn their cost on large codebases with
several contributors enforcing boundaries. This is a focused single-developer tool, and
there Nest is mostly ceremony: module boilerplate, a decorator learning surface, and —
critically — friction at the one genuinely hard part, since its WebSocket gateways are
socket.io-shaped and do not hand you the HTTP `upgrade` event.

Fastify gives schema validation, pino, plugin encapsulation (most of Nest's modularity
benefit), `.inject()` for tests with no network, and direct access to the underlying Node
HTTP server — which is exactly what the OCPP upgrade handler needs.

*Nest would win* if this became a team project with many bounded modules, or if you wanted
its microservice transports. Neither applies.

**3. SSE for the operator event stream, not a second WebSocket.**

The operator stream is strictly server→client: commands travel over REST, and nothing the
browser does needs a socket. For that shape SSE is simply better:

- auto-reconnect is built into `EventSource`, with no backoff code to write
- `Last-Event-ID` gives replay-after-reconnect nearly free, so a dropped connection does
  not leave the dashboard silently stale
- no ping/pong keepalive logic, no close-code handling
- it is plain HTTP, so the Vite dev proxy forwards it with zero configuration

That leaves exactly **one** WebSocket server in the codebase — the OCPP one — which is the
only place the complexity is unavoidable.

#### Why these, briefly

**TypeScript** is not just convenience here. One schema definition serves OCPP validation,
the REST API and the UI's forms, with no codegen bridge between languages. `ws` is the best
raw-control WebSocket library in any ecosystem. And Node's event loop is ideal for this
specific load: hundreds of sockets that are idle almost all the time, waking on a heartbeat
every 30–300 s. Go would give concurrency we do not need; Python's
[mobilityhouse/ocpp](https://github.com/mobilityhouse/ocpp) would save protocol work but
split the language and hide the frames this tool exists to show.

**SQLite** is the correct engineering choice at this scale, not a compromise. One writer,
WAL mode for concurrent reads, file-copy backups, no daemon. `better-sqlite3` is
synchronous, so batch frame-log inserts inside a transaction rather than one statement per
frame. Switch to Postgres only if this is ever hosted for more than one operator, or if
full-text search over frame payloads becomes a real requirement.

**Drizzle** is a thin typed layer over SQL with no codegen step or separate query engine,
and it drops to raw SQL cleanly — which the frame-log pagination and aggregation queries
will want.

**React + Vite** wins on the specific components this app needs: the frame log is a
high-volume streaming list that *must* be virtualized, and TanStack Virtual plus TanStack
Table are the best tools for that in any ecosystem. shadcn/ui gives accessible primitives
you own outright. Svelte would be pleasanter to write and leaner; its virtualization and
component ecosystem are thinner.

#### Patterns worth fixing now

- **SSE + Query.** An SSE event carries its payload, so apply it with
  `queryClient.setQueryData` and fall back to `invalidateQueries` only for aggregates.
  Do not refetch the fleet on every status change.
- **Event buffer outside React state.** The frame log can receive hundreds of frames a
  second under load. Keep a ring buffer (cap ~5 000) in a small store exposed via
  `useSyncExternalStore`, so a frame arriving does not re-render the whole dashboard.
- **Batch log writes.** Accumulate `ocpp_messages` rows and flush on a short timer inside
  one transaction.
- **Separate listeners for chargers and operator.** Chargers are untrusted field devices;
  they must not be able to reach the operator API at all.

#### Processes and ports

| Port | Listener | Serves |
| --- | --- | --- |
| `9000` | `ws` | OCPP only — `ws://localhost:9000/ocpp16/<identity>` |
| `3001` | Fastify | Operator REST API + `GET /api/events` (SSE) |
| `3000` | Vite | Dev server, proxies `/api` to `3001`; absent in production |

One Node process owns both `9000` and `3001`, which is what keeps a command dispatch an
in-memory socket lookup instead of IPC. In production Fastify also serves the built UI from
`apps/web/dist`.

For anything beyond localhost, OCPP needs `wss` with TLS and security profile 2; Basic auth
over plain `ws` (profile 1) is a localhost-only convenience.

---

## 4. Data model

```
tariffs ──────┐
              │ (nullable FK)
chargers ─────┼──< connectors
     │        │
     │        └──< transactions ──< meter_values
     │
     ├──< ocpp_messages      (audit log, both directions)
     └──< commands           (operator-initiated calls + outcome)

id_tags        (standalone authorization whitelist)
```

### `chargers`

| Column | Notes |
| --- | --- |
| `id` | Internal surrogate key. |
| `identity` | **Unique.** The OCPP identity in the WS URL. Immutable after creation. |
| `auth_key` | Secret for HTTP Basic on the WS upgrade. Generated at creation. Store a hash. |
| `registration_status` | `Pending` \| `Accepted` \| `Rejected` — mirrors what we answer `BootNotification` with. |
| `connection_status` | `NeverSeen` \| `Online` \| `Offline` — our own view, driven by socket + heartbeat watchdog. |
| `vendor`, `model`, `serial_number`, `firmware_version` | Expected values at creation; overwritten with what `BootNotification` actually reports. |
| `connector_count` | Expected. Reconciled against `StatusNotification` / `GetConfiguration` `NumberOfConnectors`. |
| `heartbeat_interval_s` | What we tell the charger in `BootNotification.conf`. |
| `tariff_id` | Nullable FK. |
| `last_seen_at` | Updated on *every* inbound frame, not just heartbeats. |

### `connectors`

`(charger_id, connector_number)` unique. Holds `status` (the 9 OCPP statuses),
`error_code`, `info`, `updated_at`. Row for `connector_number = 0` represents the
charge point itself.

### `id_tags`

`id_tag` (unique), `parent_id_tag`, `status` (`Accepted` | `Blocked` | `Expired` |
`Invalid` | `ConcurrentTx`), `expiry_date`. This is the authorization whitelist that
`Authorize` and `StartTransaction` consult.

### `transactions`

| Column | Notes |
| --- | --- |
| `ocpp_transaction_id` | **Positive int32**, assigned by us. Not a UUID — the spec is an integer and chargers will reject anything else. |
| `charger_id`, `connector_id`, `id_tag` | |
| `meter_start`, `meter_stop` | Wh, as reported. |
| `started_at`, `stopped_at` | Charger-reported timestamps (UTC). |
| `stop_reason` | OCPP `Reason` enum. |
| `energy_wh` | Derived: `meter_stop - meter_start`. Stored so cost is reproducible. |
| `tariff_id`, `cost_breakdown` | Tariff snapshot (see §6.3) and JSON breakdown. |
| `status` | `Active` \| `Completed` \| `Orphaned`. |

### `tariffs`

`name`, `currency`, `session_fee`, `price_per_kwh`, `price_per_minute`,
`idle_fee_per_minute`, `idle_grace_minutes`, `is_active`.

### `ocpp_messages`

Every frame, both directions: `charger_id`, `direction`, `message_type`, `action`,
`message_id`, `payload` (JSON), `error_code`, `created_at`, `duration_ms` (for calls we
made). This table is the product's most useful feature — do not treat it as an afterthought.

### `commands`

`charger_id`, `action`, `request_payload`, `status`
(`Pending` | `Accepted` | `Rejected` | `TimedOut` | `Error`), `response_payload`,
`error_code`, `created_at`, `resolved_at`.

---

## 5. The four flows

### 5.1 Create a charger

Pure CSMS-side bookkeeping; no network involved.

1. Operator submits: `identity`, optional vendor/model/serial, `connector_count`,
   `heartbeat_interval_s`, optional `tariff_id`.
2. Server validates `identity` is unique and URL-safe, generates an `auth_key`,
   inserts the charger with `registration_status = Pending`,
   `connection_status = NeverSeen`.
3. Server creates `connector_count + 1` connector rows (including `0`), all
   `Unavailable` until the charger reports otherwise.
4. UI shows the **connection details** to configure on the charger:

   ```
   URL       ws://<host>:9000/ocpp16/<identity>
   Username  <identity>
   Password  <auth_key>        (shown once)
   ```

**Decision — unknown chargers.** A charger connecting with an identity we do not know
is, by default, **rejected at the WebSocket upgrade** with HTTP 401. A global setting
`allowUnknownChargers` flips this to auto-create the row with `registration_status =
Pending`, which is convenient for lab work. Default to strict.

### 5.2 Onboard it

```mermaid
sequenceDiagram
    participant C as Charger
    participant G as OCPP Gateway
    participant Core
    participant UI

    C->>G: WS upgrade /ocpp16/CP-001 (subprotocol ocpp1.6, Basic auth)
    G->>Core: lookup identity + verify auth_key
    alt unknown or bad credentials
        G-->>C: HTTP 401, close
    end
    G-->>C: 101 Switching Protocols
    C->>G: [2, "1", "BootNotification", {vendor, model, ...}]
    G->>Core: BootNotification
    Core->>Core: store reported vendor/model/firmware
    alt auto-accept enabled
        Core-->>G: status Accepted, interval 300, currentTime
    else manual approval
        Core-->>G: status Pending, interval 30, currentTime
        Core->>UI: charger awaiting approval
    end
    G-->>C: [3, "1", {...}]
    C->>G: StatusNotification (connector 1, Available)
    C->>G: Heartbeat (every interval)
    Note over Core,UI: connection_status = Online
```

**While `Pending`**, the spec allows the charger to send only `BootNotification`,
`Heartbeat`, and `StatusNotification`. We use that window to configure it. On operator
approval the CSMS runs an **onboarding sequence**:

1. `GetConfiguration` with no keys → read everything the charger supports; persist it.
2. `ChangeConfiguration` for our desired values, typically:
   - `MeterValueSampleInterval` = `60`
   - `MeterValuesSampledData` = `Energy.Active.Import.Register,Power.Active.Import,SoC`
   - `HeartbeatInterval` = `300`
   - `AuthorizeRemoteTxRequests` = `false` (so remote start does not need a second Authorize round-trip)
3. Honour `RebootRequired` responses: if any key returns it, issue `Reset` (`Soft`).
4. `TriggerMessage` → `StatusNotification` for each connector to sync state.
5. Set `registration_status = Accepted`. The charger re-sends `BootNotification` and now
   gets `Accepted`.

Record each step against the charger so the UI can show an onboarding checklist with
per-step pass/fail. Steps 1–4 are best-effort: a charger that answers `NotSupported`
should still onboard.

### 5.3 Attach a tariff

OCPP 1.6 has **no concept of a tariff**. There is no message to send a price to a
charger. A tariff here is purely a CSMS-side pricing model applied to transaction data
we already collect. Be explicit about this in the UI so it is never mistaken for
something the charger enforces.

**Model.** Four additive components:

```
cost = session_fee
     + (energy_wh / 1000) * price_per_kwh
     + charging_minutes   * price_per_minute
     + idle_minutes       * idle_fee_per_minute
```

where `idle_minutes = max(0, (stopped_at - last_energy_increase_at)/60 - idle_grace_minutes)`.

Worked example — 22.4 kWh over 95 minutes, car left plugged in 40 minutes after it
finished, tariff `{session_fee: 0.50, price_per_kwh: 0.42, price_per_minute: 0,
idle_fee_per_minute: 0.10, idle_grace_minutes: 15}`:

| Component | Calculation | Amount |
| --- | --- | --- |
| Session fee | flat | 0.50 |
| Energy | 22.4 × 0.42 | 9.41 |
| Time | 95 × 0 | 0.00 |
| Idle | (40 − 15) × 0.10 | 2.50 |
| **Total** | | **12.41** |

**Assignment** is charger-level (`chargers.tariff_id`), plus one tariff flagged as the
global default for chargers with none. Connector-level and id-tag-level tariffs are a
later refinement; do not build them now.

**Snapshot on completion.** When a transaction completes, copy the tariff's *values*
into `cost_breakdown`, not just its id. Editing a tariff must never silently rewrite the
cost of past sessions.

**Stretch:** push running cost to the charger's display via `DataTransfer` with a vendor
id. Entirely vendor-specific and optional.

### 5.4 Run remote commands

```mermaid
sequenceDiagram
    participant UI
    participant API
    participant Core
    participant G as Gateway
    participant C as Charger

    UI->>API: POST /chargers/CP-001/commands {action, payload}
    API->>Core: validate payload against action schema
    Core->>Core: insert command row (Pending)
    Core->>G: send CALL, register msgId + 30s timer
    G->>C: [2, "a7f", "RemoteStartTransaction", {...}]
    API-->>UI: 202 Accepted {commandId}
    C-->>G: [3, "a7f", {status: "Accepted"}]
    G->>Core: resolve msgId
    Core->>Core: command row -> Accepted
    Core->>UI: push command resolved (WS)
    Note over C: ...charger then acts...
    C->>G: [2, "9", "StartTransaction", {...}]
    Core->>UI: push transaction started (WS)
```

**The distinction that matters most:** `RemoteStartTransaction` returning `Accepted`
means *the charger accepted the instruction*. It does **not** mean a transaction
started. The transaction appears later, as a separate charger-initiated
`StartTransaction` — and may never arrive. The UI must show these as two separate facts.
Conflating them is the single most common CSMS bug.

Commands to implement, in order of usefulness:

| Action | Key fields | Response |
| --- | --- | --- |
| `RemoteStartTransaction` | `idTag`, `connectorId?` | `Accepted` \| `Rejected` |
| `RemoteStopTransaction` | `transactionId` | `Accepted` \| `Rejected` |
| `TriggerMessage` | `requestedMessage`, `connectorId?` | `Accepted` \| `Rejected` \| `NotImplemented` |
| `ChangeAvailability` | `connectorId`, `type` | `Accepted` \| `Rejected` \| `Scheduled` |
| `UnlockConnector` | `connectorId` | `Unlocked` \| `UnlockFailed` \| `NotSupported` |
| `Reset` | `type` (`Soft`\|`Hard`) | `Accepted` \| `Rejected` |
| `GetConfiguration` | `key?[]` | `configurationKey[]`, `unknownKey[]` |
| `ChangeConfiguration` | `key`, `value` | `Accepted` \| `Rejected` \| `RebootRequired` \| `NotSupported` |
| `ClearCache` | — | `Accepted` \| `Rejected` |
| `ReserveNow` / `CancelReservation` | | later |
| `SetChargingProfile` / `ClearChargingProfile` | | later |

---

## 6. Hard parts

These are the things that will actually cost time. Decide them before writing code.

### 6.1 Duplicate connections

A charger that loses network often reconnects before the old TCP socket is reaped,
giving two live sockets for one identity. **Policy: newest wins.** On a successful
upgrade for an identity that already has a socket, close the old one with code `1000`
and replace it. Never keep both — you will send commands into a dead socket.

### 6.2 Offline queueing and replayed timestamps

Chargers buffer messages while offline and flush them on reconnect, with their
**original** timestamps. Consequences:

- Never use receipt time as event time. Use the charger's `timestamp` field, and store
  our receipt time separately.
- `StopTransaction` can arrive for a `transactionId` we never issued (we restarted, or
  the start was lost). Handle it: create an `Orphaned` transaction, record what we know,
  do not crash and do not refuse the frame.
- `StartTransaction` can be retried after a response was lost, producing two starts for
  one physical session. Dedupe on `(charger, connector, idTag, meterStart, timestamp)`
  within a short window and return the *same* `transactionId`.

### 6.3 Clock skew

Store all timestamps as UTC ISO-8601. Chargers routinely have wrong clocks; our
`BootNotification` and `Heartbeat` responses carry `currentTime`, which is how they
correct themselves. Log skew when a charger's timestamp is more than a few minutes from
ours — it makes idle-time billing wrong and is worth surfacing.

### 6.4 Request correlation and timeouts

One registry per connection: `msgId → {action, resolve, reject, timer, startedAt}`.

- Time out calls after **30s** and resolve the command row as `TimedOut`.
- A late CALLRESULT for an already-timed-out msgId must be logged and discarded, not
  thrown.
- Serialize calls per charger. Some chargers mishandle concurrent in-flight calls, so a
  per-charger queue with depth 1 is the safe default; make it configurable.

### 6.5 Heartbeat watchdog

Mark a charger `Offline` when no frame arrives for `heartbeat_interval * 2 + 60s`. Drive
it from a single periodic sweep over `last_seen_at`, not a timer per charger.

### 6.6 Strict vs permissive validation

Real chargers send slightly non-conformant payloads. Validate strictly, but on failure
**log the violation and the raw frame, then decide per-direction**: reject inbound calls
with a `FormationViolation`/`TypeConstraintViolation` CALLERROR as the spec requires, but
never let a validation error take the process down. Keep a counter per charger — a
charger failing validation constantly is a finding worth showing the operator.

> We have already seen this for real: the SAP simulator's EVlink and Schneider templates
> generate a `chargeBoxSerialNumber` of 41 characters against a spec maximum of 25, and
> fail `BootNotification` client-side. Expect this class of problem to be normal.

---

## 7. Operator API

REST for actions and CRUD, one SSE stream for live state. No WebSocket here — the
only WebSocket in the system is the OCPP listener on port 9000, which chargers
connect to (§2). Operators never open one.

```
# chargers
GET    /api/chargers
POST   /api/chargers
GET    /api/chargers/:identity
PATCH  /api/chargers/:identity
DELETE /api/chargers/:identity
POST   /api/chargers/:identity/approve        # Pending -> Accepted + onboarding sequence
POST   /api/chargers/:identity/reject
POST   /api/chargers/:identity/tariff         # { tariffId }
GET    /api/chargers/:identity/messages       # audit log, paged + filterable
GET    /api/chargers/:identity/configuration  # last known GetConfiguration result

# commands
POST   /api/chargers/:identity/commands       # { action, payload } -> 202 { commandId }
GET    /api/commands/:id

# tariffs, id tags
GET|POST         /api/tariffs
GET|PATCH|DELETE /api/tariffs/:id
GET|POST         /api/idtags
GET|PATCH|DELETE /api/idtags/:idTag

# transactions
GET    /api/transactions          # ?chargerId= &status= &from= &to=
GET    /api/transactions/:id      # incl. meter values + cost breakdown

# live
GET    /api/events                            # SSE stream
```

`POST /commands` returns `202` with a `commandId` immediately — it does **not** block on
the charger. The outcome arrives over the SSE stream. Blocking an HTTP request on a
possibly-offline charger is how these tools end up feeling broken.

`/api/events` is an **SSE** stream pushing discriminated-union events:
`charger.connected`, `charger.disconnected`, `charger.updated`,
`connector.status_changed`, `transaction.started`, `transaction.updated`,
`transaction.completed`, `command.resolved`, `ocpp.message`.

---

## 8. UI

Four screens. Keep the raw protocol visible on all of them.

1. **Fleet** — table of chargers: identity, connection status, registration status,
   connector chips coloured by OCPP status, current session, assigned tariff. Live.
2. **Charger detail** — the main workspace:
   - header with identity, vendor/model/firmware, last seen, tariff
   - onboarding checklist (for `Pending` chargers) with an **Approve** action
   - connector cards, each with its status and relevant command buttons
   - **command panel**: pick an action, get a form generated from its Zod schema, send,
     see the response inline
   - **live frame log**: every CALL/CALLRESULT/CALLERROR in both directions, with
     direction arrows, action, duration, and expandable JSON
3. **Tariffs** — CRUD, plus a cost calculator preview ("22.4 kWh over 95 min → 12.41")
   so pricing can be sanity-checked without running a session.
4. **Sessions** — transaction list and detail with a meter-value chart and the cost
   breakdown as a table of components.

Connection details for a newly created charger are shown once, with a copy button,
including the generated password.

---

## 9. Milestones

Each phase ends in something demonstrable against the SAP simulator. Do not start a
phase before the previous one's acceptance check passes.

### Phase 0 — Protocol floor
Project skeleton. WS server on `9000` accepting `ocpp16/:identity`, no auth, no
persistence. Answers `BootNotification` (`Accepted`), `Heartbeat`, `StatusNotification`.
Logs every frame to stdout.

*Acceptance:* run this CSMS with `OCPP_PORT=8010` and see the SAP simulator's stations
reach `Accepted` and heartbeat with no edit to the simulator at all — see §10.

### Phase 1 — Registry and onboarding
SQLite + migrations. Charger and connector tables. Basic auth on upgrade. Unknown-charger
policy. `Pending`/`Accepted` flow with manual approval and the onboarding sequence.
Heartbeat watchdog.

*Acceptance:* create a charger in the API, connect the simulator as that identity, see it
`Pending`; approve it; see configuration keys read and written, and status reach
`Accepted` / `Online`. Connecting with a wrong password gets 401.

### Phase 2 — Operator API and UI shell
Fastify REST + `/api/events`. React app with Fleet and Charger-detail screens, live frame
log, and the create-charger form.

*Acceptance:* the whole of Phase 1 is doable from the browser with no curl.

### Phase 3 — Transactions
`Authorize`, `StartTransaction`, `StopTransaction`, `MeterValues`. Id-tag whitelist.
`transactionId` allocation. Dedupe and orphan handling from §6.2. Sessions screen with
meter chart.

*Acceptance:* drive a full session from the simulator's own UI and see it appear, update,
and complete in ours, with correct energy. Kill the CSMS mid-session, restart, and
confirm the `StopTransaction` is handled as an orphan rather than crashing.

### Phase 4 — Tariffs and cost
Tariff CRUD, charger assignment, default tariff, cost engine, snapshot-on-completion,
cost breakdown in the UI, calculator preview.

*Acceptance:* the worked example in §5.3 reproduces exactly. Editing a tariff afterwards
leaves the completed session's cost unchanged.

### Phase 5 — Remote commands
Command registry, per-charger queue, 30s timeouts, schema-generated forms, the full table
from §5.4, command history.

*Acceptance:* `RemoteStartTransaction` against a simulator station starts a real session;
the UI shows command-accepted and transaction-started as distinct events. A command to an
offline charger resolves as `TimedOut`, not a hang.

### Phase 6 — Hardening
Duplicate-connection eviction, validation-failure counters, clock-skew warnings,
reconnect storms, `ocpp_messages` retention/pagination, structured logging, a scripted
fake charge point for deterministic tests, README and screenshots.

*Acceptance:* 50 simulated stations connected at once stays responsive; test suite covers
the §6 edge cases without needing the simulator.

### Later, if it earns its place
OCPP 2.0.1 (`BootNotification` → `TransactionEvent` replaces Start/Stop, `SetVariables`
replaces `ChangeConfiguration`), smart charging profiles, reservations, CSV/JSON export,
TLS + security profiles 2/3, native tariff support via 2.0.1 `CostUpdated`.

---

## 10. Testing

Three layers, in increasing cost:

1. **Unit** — cost engine, Zod schemas, state transitions. No sockets. This is where the
   edge cases from §6 belong.
2. **Scripted charge point** — a small in-repo fake that opens a WS and plays a scripted
   frame sequence, including malformed frames and silent disconnects. Deterministic, fast,
   runs in CI.
3. **SAP simulator** — the realistic fleet. Catches what we would never think to script,
   including genuinely non-conformant behaviour. Manual, not in CI.

Pointing the simulator at this CSMS: nothing in the simulator changes. Its pristine
default `supervisionUrls` is already `ws://localhost:8010/OCPP16/5be7fb271014d90008992f06`
and it appends the station identity as the last path segment, so running this CSMS with
`OCPP_PORT=8010` is the whole of it. `/OCPP16` matches our default base path (the match is
case-insensitive) and the hex segment between it and the identity is carried as
`connection.extra`, where Phase 2 will read it as a tenant.

The simulator is a read-only fixture. If it ever has to be aimed somewhere else, it reads
`EVSE_ASSETS_DIR` from the environment, which redirects it without touching its files.

---

## 11. Repository layout

A pnpm workspace with two apps and one shared package.

```
Turing-CSMS/
├── PLAN.md
├── README.md
├── pnpm-workspace.yaml
├── package.json                    # scripts only; deps live in the workspaces
├── packages/
│   └── shared/
│       └── src/
│           ├── ocpp/
│           │   ├── json-schemas/   # official OCPP 1.6 schemas, vendored verbatim
│           │   ├── generated.d.ts  # types generated from them at build time
│           │   └── actions.ts      # action registry: name -> schema + direction
│           ├── api/                # Zod DTOs for the REST API
│           └── events.ts           # Zod union for the SSE stream
├── apps/
│   ├── server/                     # Fastify
│   │   └── src/
│   │       ├── ocpp/
│   │       │   ├── index.ts         # plugin: registers listener + providers
│   │       │   ├── gateway.ts      # ws Server, upgrade + Basic auth + subprotocol
│   │       │   ├── connection.ts   # one charger: msgId registry, send queue, timeouts
│   │       │   ├── framing.ts      # CALL/CALLRESULT/CALLERROR encode + decode
│   │       │   ├── validate.ts     # Ajv instance + compiled official schemas
│   │       │   └── handlers/       # one per inbound action
│   │       ├── chargers/           # registry, onboarding sequence, watchdog
│   │       ├── transactions/       # lifecycle, dedupe, orphan handling
│   │       ├── authorization/      # id tags
│   │       ├── tariffs/            # cost engine
│   │       ├── commands/           # dispatch + command rows
│   │       ├── events/             # SSE stream + in-process event bus
│   │       ├── db/
│   │       │   ├── schema.ts       # Drizzle
│   │       │   └── migrations/
│   │       └── main.ts
│   └── web/                        # React + Vite
│       └── src/
│           ├── screens/            # Fleet, ChargerDetail, Tariffs, Sessions
│           ├── components/
│           │   └── ui/             # shadcn/ui
│           └── lib/                # api client, event stream, query hooks
└── tests/
    ├── unit/                       # cost engine, schemas, state transitions
    └── fake-charge-point/          # scripted ws client for deterministic tests
```

---

## 12. Open questions

Worth settling early; each changes real design.

1. **Auto-accept by default?** Strict manual approval teaches the `Pending` flow, which is
   the point of the tool — but it is friction every time you connect a charger. Suggest:
   manual by default, with a clearly-labelled toggle.
2. **Is `connectorId 0` a connector row, or a column on the charger?** A row keeps the
   status logic uniform; a column is less surprising in the UI. Suggest: row, hidden in UI.
3. **Retention for `ocpp_messages`.** 50 stations heartbeating at 30s is ~144k frames/day.
   Cap by age or by count per charger, and decide before the table makes the UI slow.
4. **Does the tariff need time-of-use windows?** Flat pricing is enough to prove the
   model; day/night rates are what people actually ask for next.
5. **Is a single operator really enough?** If this ever gets shared, auth on the operator
   API stops being optional. Suggest: keep it single-operator, bind to localhost, and do
   not pretend otherwise.
