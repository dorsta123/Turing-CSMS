# Spec — Phase 3: Transactions, and the agent-facing surface

Status: agreed, not implemented. Supersedes PLAN.md §9 Phase 3 where the two conflict.

## 1. Why this spec exists

PLAN.md was written before the project had a purpose beyond itself. It now has one:
**this CSMS is substrate for an AI agent that acts as a live fleet operator.** The agent
watches sessions in flight and acts on them.

That reframes Phase 3. The transaction data model *is the agent's world model* —
everything the agent can know about a charging session, it knows because Phase 3 wrote it
down. Schema and API shape are load-bearing. Protocol edge cases mostly are not.

Two consequences:

- `RemoteStartTransaction` and `RemoteStopTransaction` move out of Phase 5 and into this
  spec. They are blocked on transactions existing, and a live operator without them is
  read-only. The other four missing §5.4 commands (`ChangeAvailability`,
  `UnlockConnector`, `Reset`, `ClearCache`) stay in Phase 5 and are unblocked.
- Phase 6 hardening is explicitly not a goal. This is not production grade.

## 2. Decisions

Settled by grilling. Each row is a closed decision; the rationale is here so a future
reader can tell a choice from an accident.

| # | Decision | Rationale |
|---|---|---|
| D1 | Agent is a **live operator**: observes sessions in flight and acts on them | Chosen over read-only analyst. Drives everything below. |
| D2 | Of §6.2, keep **event-time discipline** and **orphan handling**; **drop dedupe** | Timestamps are nearly free and getting them wrong poisons every temporal answer the agent gives. Orphans are hit constantly in dev on restart. Dedupe defends a network pathology a local simulator won't produce. |
| D3 | **Real `id_tags` table, status only** — no expiry, no parent tags | A rejection path that exists lets the agent answer "why was this charge refused?". Expiry and parent grouping have no bearing on the goal. |
| D4 | Agent reads live state by **subscribing to the event stream** | Chosen over polling REST. See D9, which makes it workable. |
| D5 | **Full `MeterValues` sample history** is stored, all measurands | Chosen over energy-register-only. Enables the meter chart and "was this session charging slowly?". |
| D6 | A remote stop uses **two-stage status**: `Accepted` on the command, plus `fulfilled_at` when the matching `StopTransaction` lands | An agent reporting "I stopped the session" on a bare acknowledgement is the likeliest way this embarrasses us. Resolving the command on the physical event instead would block the depth-one per-charger queue. |
| D7 | Commands affecting a live session **require human approval** | Not for safety — there is no real car. An agent that proposes rather than acts is the demonstrable artefact. |
| D8 | `ocpp_transaction_id` is **SQLite autoincrement** | Monotonic, int32-safe, and gives a stable human-readable handle for debugging agent transcripts. |
| D9 | **Durable event log with a monotonic cursor.** SSE becomes a wake-up nudge; the cursor endpoint is the data path | An LLM agent holds no socket between turns. Also yields a replayable transcript of what the agent knew and when — the only way to debug a bad call. |
| D10 | `meter_values` is **tall**, with a **SQL view** pivoting energy and power | Tall is faithful to OCPP's open-ended `sampledValue[]` and its phases. The view keeps common queries cheap without lying about the protocol. |
| D11 | A `StartTransaction` on a connector with an unfinished transaction **closes the old, opens the new** — as `Abandoned` if it was never proven, `Orphaned` if it was. *Revised by D14.* | The charger is the authority on physical reality. Rejecting leaves a stuck row that poisons every "what is charging now" answer. Allowing both makes the live row non-unique per connector. |
| D12 | An orphaned transaction **stores what arrived and leaves the rest null** | Nulls meaning "unknown" are honest. Inferring the connector from recent `StatusNotification` writes a guess into a column indistinguishable from a fact. |
| D13 | The approval gate lives **in the API**, not in the agent | A guardrail in the agent is made of politeness. In the API it holds for curl and the UI too, and an approval queue is a visible artefact. |
| D14 | A `StartTransaction` opens a session as **`Starting`, not `Active`**. It is promoted on the first proof of power — a `Charging` `StatusNotification` on its connector, or a `MeterValues` quoting its id — and **`Abandoned`** by a sweep if no proof arrives within `PROOF_GRACE_MS` (5 min) | §4.8 gives a charge point no frame in which to retract an announced start, so an occupied connector, an unplugged cable or a locally refused tag all end in silence. Recording the announcement as a charge is what left rows reading `Active` with nothing charging. `Active` now means measured, which is what every screen and every agent tool already reads it to mean. Both proofs, because `Charging` is an event and arrives in ~1s while a reading is a sample up to an interval behind — but a charger that reports no connector status still samples its meter. |
| D15 | A `RemoteStartTransaction` is **refused when the target connector cannot begin a charge** — `Charging`, either `Suspended`, `Finishing`, `Faulted`, `Unavailable`, `Reserved`; allowed on `Available`, `Preparing` or an unreported connector. With no `connectorId`, refused only when no socket is free | The connector status we already store is the only evidence of physical reality we hold, and the start path ignored it. Prevention is cheaper and more truthful than reconciliation: D14 records the phantom honestly, D15 stops most of them existing. `Available` stays allowed because starting before plugging in is legitimate and merely times out; an unreported connector stays allowed because a refusal there would be a guess dressed as a fact. |
| D18 | Approval **keeps `registrationStatus: 'Pending'`** and records itself only as `needsOnboarding`. The UI reads that back and shows "Approved, configuring" rather than bare `Pending` | §4.2.1's `Pending` *is* "accepted, still being configured": a charge point in that state sends nothing except what the CSMS triggers, which is exactly what the onboarding run depends on. Setting `Accepted` on approval would let a charger begin normal operation before we had configured it. The defect was never the stored status but its presentation — `needsOnboarding` was the only durable trace of the operator's decision and nothing read it, so an approved charger looked undecided on any freshly opened page and was offered for approval again. Observed on CS-EVLINK-00003, approved twice. A charger that never sends a BootNotification can never finish onboarding and so never reaches `Accepted`; the screen now says so instead of implying nobody has decided. |
| D17 | The unproven sweep (D14) **skips sessions on a charger that is not `Online`**, and the grace period resumes on reconnect. A session carries `chargerConnectionStatus` and `chargerLastSeenAt` alongside its status | `Abandoned` asserts the charge never began. An offline charger offers a second reading of the same silence — §6.2 has it buffering MeterValues and the StopTransaction and flushing them on reconnect — so sweeping would read our own deafness as the charger's failure. A charge does not end because we stopped watching it: connectivity and session state are separate axes, as registration and connection are on a charger. The two fields let a screen or an agent say "charging, last confirmed 19:25" instead of "charging". Note that presence is cleared on startup, so nothing is swept until a charger reconnects. |
| D16 | The command runner is attached **on connect**, not on `BootNotification` | §4.2 asks for a boot when a charge point *starts up*, not on every socket. A station that reconnects after a blip or a CSMS restart may simply resume talking — and was reported `Online` while every command to it answered "is not connected". Observed live on `Maverick` and on three stations after a restart. The cost is that a connected-but-unbooted charger now takes a 30s timeout instead of a fast refusal. |
| D19 | A `StopTransaction` absorbed onto a session we had already closed sets it to **`Orphaned`, whatever it was before** — so an `Abandoned` one is corrected rather than left as it was | `Abandoned` asserts the charge never began (D14). A `StopTransaction` quoting its id is the charger stating that it did begin and has now ended, which is the only frame that can disprove an abandonment, and it arrives with a meter reading. Before this the absorb path wrote the ending and the measured energy onto the row and left the status alone, because it was written when `Orphaned` was the only status it could meet. Observed live on tx 23: `Abandoned`, carrying 211 Wh. `Orphaned` and not `Completed` — both readings are the charger’s own, but we never watched the charge happen, which is what `Orphaned` means. The two started 5 ms apart on the same connector, so D11 closed the first while it was still unproven. |

## 3. Data model

New schema files under `apps/server/src/db/schema/`. Column notes only — exact Drizzle
syntax follows the existing files' conventions.

### 3.1 `transactions`

| Column | Notes |
|---|---|
| `ocpp_transaction_id` | PK, autoincrement, positive int32. Issued by us (D8). The integer the charger sees. |
| `charger_id` | FK. |
| `connector_id` | Nullable — unknown for orphans (D12). |
| `id_tag` | As presented. Not a FK: a tag may be unknown to us and still appear. |
| `meter_start`, `meter_stop` | Wh, as reported. `meter_stop` null while `Active`, and null forever for orphans. |
| `started_at`, `stopped_at` | **Charger-reported** UTC timestamps (D2). |
| `started_received_at`, `stopped_received_at` | **Our** receipt times. Separate columns, never conflated (D2). |
| `stop_reason` | OCPP `Reason` enum, nullable. |
| `energy_wh` | Derived `meter_stop - meter_start`, stored. Null when either end is unknown. Never fabricated. |
| `status` | `Active` \| `Completed` \| `Orphaned`. |

Indexes: by `charger_id`, and a partial index on `status = 'Active'` for live-state reads.

`tariff_id` and `cost_breakdown` from PLAN.md §4 are **omitted** — Phase 4, not this spec.

### 3.2 `id_tags`

`id_tag` (PK), `status` (`Accepted` | `Blocked`), `label`, `created_at`. Nothing else (D3).

Seed with four tags, at least one `Blocked`, so a denial is demonstrable.

### 3.3 `meter_values`

Tall (D10). One row per sampled value:

`id` (PK), `ocpp_transaction_id` (FK), `charger_id`, `connector_id`,
`sampled_at` (charger-reported), `received_at` (ours), `measurand`, `phase` (nullable),
`unit`, `value` (REAL), `context`, `location`.

Index on `(ocpp_transaction_id, sampled_at)`.

**View `meter_readings`** pivots the two measurands that matter into columns:
`(ocpp_transaction_id, sampled_at, energy_wh, power_w)`, where `energy_wh` is
`Energy.Active.Import.Register` and `power_w` is `Power.Active.Import`. Charts and agent
queries hit the view; nothing is lost from the table.

### 3.4 `domain_events`

The agent's data path (D9).

`seq` (PK, autoincrement — the cursor), `occurred_at` (domain time),
`recorded_at` (ours), `type`, `charger_id` (nullable), `ocpp_transaction_id` (nullable),
`payload` (JSON).

Distinct from `ocpp_messages`, which is the wire. This is the domain level: things an
operator would care about, not every frame.

Event types this spec emits: `TransactionStarted`, `TransactionCompleted`,
`TransactionOrphaned`, `AuthorizeRejected`, `MeterSampleRecorded` (throttled — see §6),
`CommandProposed`, `CommandApproved`, `CommandAccepted`, `CommandFulfilled`,
`CommandTimedOut`.

### 3.5 `commands` — additions

Existing table gains:

- `status` gains `PendingApproval` (D13) and `Fulfilled` (D6).
- `fulfilled_at` — set when the physical consequence is observed (D6).
- `approved_at`, `approved_by` — nullable.
- `ocpp_transaction_id` — nullable FK, set when a command is about a specific transaction.

## 4. Message handlers

All four replace or extend stubs in `apps/server/src/ocpp/`.

### 4.1 `Authorize`

Look up `id_tags`. Unknown tag → `Invalid`; a tag present and blocked → `Blocked`.
Return `idTagInfo.status` accordingly.

`Invalid` is deliberately absent from `ID_TAG_STATUSES`: the table holds only the
two states a row can be in, and an unknown tag needs no row to say it is unknown.
On anything other than `Accepted`, emit `AuthorizeRejected`.

No cache, no `ClearCache` interaction (D3).

### 4.2 `StartTransaction`

1. Resolve the id tag as in 4.1. A non-`Accepted` tag is still answered with a
   `transactionId` per the 1.6 spec — the charger decides what to do about it.
2. If the connector already has an unfinished (`Starting` or `Active`) transaction, close
   it with `meter_stop` null and `stopped_at` null: `Starting` becomes `Abandoned`,
   `Active` becomes `Orphaned`, and the matching event is emitted (D11, D14).
3. Insert the new row, `status = 'Starting'`, `started_at` from the charger's `timestamp`,
   `started_received_at` from our clock (D2). It becomes `Active` only on proof of power
   (D14).
4. Return the autoincrement id (D8).
5. Emit `TransactionStarted`.

No dedupe window (D2). Leave a comment at the insert noting the omitted
`(charger, connector, idTag, meterStart, timestamp)` tuple, so it reads as a known gap.

### 4.3 `StopTransaction`

1. Find the transaction by `transactionId`.
2. **Not found** → insert an orphan: `status = 'Orphaned'`, `connector_id` null,
   `meter_start` null, `energy_wh` null, recording `meter_stop`, `stopped_at`,
   `stop_reason`, `id_tag` (D12). Emit `TransactionOrphaned`. Return a normal
   acknowledgement — never reject the frame.
3. **Found and unfinished** (`Starting` or `Active`) → set `meter_stop`, `stopped_at` (charger-reported),
   `stopped_received_at`, `stop_reason`, compute `energy_wh`, `status = 'Completed'`.
   Emit `TransactionCompleted`.
4. **Found and already terminal** → acknowledge, change nothing, log it.
5. If a `Pending`/`Accepted` `RemoteStopTransaction` command references this transaction,
   set its `fulfilled_at` and emit `CommandFulfilled` (D6).
6. Store any `transactionData` meter values via 4.4.

### 4.4 `MeterValues`

Replaces the ack-only stub at `handler-meter-values.ts:13`.

Insert one row per `sampledValue` across every `meterValue` entry, all measurands,
preserving `phase`, `unit`, `context`, `location` (D5, D10). `sampled_at` is the
charger's timestamp; `received_at` is ours (D2).

A `MeterValues` with a `transactionId` we do not know is stored with a null FK rather
than dropped — same honesty rule as orphans.

## 5. Remote start and stop

Both ride the existing `command-runner.ts` queue and its 30s `DEFAULT_CALL_TIMEOUT_MS`.

**`RemoteStartTransaction`** — payload `idTag`, optional `connectorId`. Resolves on the
charger's `Accepted`/`Rejected`. Fulfilment is the arrival of a `StartTransaction` from
that charger on that connector within a 120s window, which sets `fulfilled_at` (D6).

**`RemoteStopTransaction`** — payload `transactionId`, which must name an `Active`
transaction. Fulfilment is the matching `StopTransaction` (§4.3 step 5).

`RemoteStopTransaction` is **approval-gated** (§6); `RemoteStartTransaction` is not.
The gate exists to stop an agent interrupting a charge that is already happening, and
starting one interrupts nothing. An earlier draft of this section said both were gated,
which contradicted §6 — §6 is correct.

Neither resolves its queue slot on the physical event — the queue is depth-one per charger
and must not be held open (D6).

Unfulfilled after the window: the command stays `Accepted` with `fulfilled_at` null. That
is a distinct and meaningful state — the charger agreed and then nothing happened — and
the agent must be able to see it.

**Where these appear in the UI.** Not on the Commands page. Remote start and stop act on
sessions, not on a charger's configuration, and mixing them in with GetConfiguration and
TriggerMessage would put an irreversible action next to three reversible ones. They live
on a **Sessions tab** instead, beside the sessions they act on, where a stop can be shown
against the charge it would end and its pending approval is visible in the same place.

**Correlation has no help from the protocol.** Nothing in OCPP 1.6 ties a
`StartTransaction` back to the `RemoteStartTransaction` that asked for it — there is no
correlation id, only a charge that begins. Fulfilment therefore matches the most recent
accepted remote start for that charger and connector within
`REMOTE_START_FULFILMENT_WINDOW_MS` (120s), treating a command that named no connector as
a match for any. A remote stop has it easier: it names a `transactionId`, and only a
command that was actually sent — `Accepted`, never `PendingApproval` — can be credited.

## 6. The approval gate

In the API (D13). Applies to any command naming a live transaction, plus
`RemoteStopTransaction` unconditionally.

- `POST /api/chargers/:identity/commands` with such a command → row written
  `PendingApproval`, **not dispatched**, 202 with the command id. Emit `CommandProposed`.
- `POST /api/commands/:id/approve` → sets `approved_at`, emits `CommandApproved`, hands
  to the runner.
- `POST /api/commands/:id/reject` → terminal `Rejected`.
- Commands not touching a live session (the three config/trigger ones) dispatch as today.

The UI grows an approval queue. It is the same gate whether the caller is the agent, the
UI, or curl.

## 7. Agent-facing API

- `GET /api/event-log?since=<seq>&limit=<n>` — the cursor read (D9). Ordered by `seq`.
  The agent persists its own position. **Not** `/api/events`: that path is already the
  SSE stream, which hijacks the socket, and one path cannot both never end and answer.
- `GET /api/sessions/active` — live transactions with latest reading from
  `meter_readings`.
- `GET /api/sessions/:id` — one transaction plus its samples.
- `GET /api/chargers/:identity/commands` — per-charger command history. Currently absent;
  only fetch-by-id exists.
- SSE stream — unchanged, now also carrying `seq` so a listener knows what to ask for.

`MeterSampleRecorded` is throttled to at most one event per transaction per 60s. Samples
are all stored; the *event log* is not a sample feed, or the agent's cursor drowns.

## 8. Acceptance

1. Drive a full session from the simulator's UI: it appears, updates with meter samples,
   and completes with correct `energy_wh`.
2. Kill the CSMS mid-session, restart, let the charger send `StopTransaction`: an
   `Orphaned` row is written with null `energy_wh`. No crash, no rejected frame.
3. Start a second session on a connector that already has one: the first becomes
   `Orphaned`, the second is `Active`, and `Active` is unique per connector.
4. A `Blocked` id tag is refused and `AuthorizeRejected` appears in the event log.
5. The agent issues a remote stop: command is `PendingApproval` and nothing reaches the
   charger until approved. After approval it goes `Accepted`, then `Fulfilled` when the
   `StopTransaction` lands.
6. An agent reading `GET /api/events?since=0` and advancing its cursor sees every
   state change, with the server restarted partway through.
7. `pnpm -w typecheck` clean; `pnpm test` green with new tests for each of the above.

## 9. Out of scope

Tariffs and cost (Phase 4). The four remaining §5.4 commands. All of Phase 6 —
duplicate-connection eviction, clock-skew warnings, reconnect storms, retention,
structured logging. `StartTransaction` dedupe (D2). Id-tag expiry and parent tags (D3).
Smart charging, OCPP 2.0.1, multi-tenancy.

## 10. Open questions

The grilling stopped before the frontier was empty. These were decided by default, not by
agreement, and are the places to look first if something feels wrong.

1. **Is there a Sessions UI screen in this phase?** PLAN.md §8 asks for one with a meter
   chart. Assumed **yes, minimal** — a table and one chart off `meter_readings` — on the
   grounds that a human needs to see what the agent sees. Could be deferred entirely.
2. **What does the simulator actually send?** The measurand set, sample interval, and
   whether it sends `transactionData` on stop are all unverified. Worth ten minutes with
   the simulator before writing the handler.
3. **Connector state vs transaction state.** `StatusNotification` is already handled;
   this spec never reconciles it with `transactions`. A connector reporting `Available`
   while a transaction is `Active` is a contradiction nothing currently detects.
4. **How does the agent authenticate?** Operator API auth is unspecified here. Assumed it
   reuses whatever the UI uses.
5. **Should `AuthorizeRejected` carry the reason?** Currently just the tag and status, so
   the agent can say a charge was refused but not much more.
6. **The 120s remote-start fulfilment window** is a guess, not a measured figure.
7. **A replayed `StopTransaction` for an id already recorded.** The orphan writer keys the
   row on the charger's own `transactionId`, so a second frame quoting it finds the
   existing row and changes nothing (§4.3 step 4). That is implemented but rests on
   SQLite's `AUTOINCREMENT` keeping the sequence above any id a charger has quoted. A
   charger quoting a near-`int32`-max id would strand the allocator.
8. ~~**`sendCommandSchema` is a closed union.**~~ **Resolved.** `RemoteStartTransaction`
   and `RemoteStopTransaction` are in the union, the gate is reachable, and both stages of
   fulfilment are implemented and tested.
9. **The `Invalid` rule is expressed twice** — in the Authorize handler's own port logic and
   in `idTagRepo.statusFor`, which the StartTransaction adapter uses. One line each, but two
   places that must agree. Worth collapsing when either is next touched.
