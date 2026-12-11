# Turing-CSMS

An interactive Charging Station Management System — an OCPP 1.6-J Central System with a
web UI, built to create a charger, onboard it, attach a tariff, and drive it with remote
commands while watching every protocol frame.

> **Status: planning.** No code yet. See **[PLAN.md](./PLAN.md)** for the design and
> build plan.

## What it will do

- **Create a charger** — register it in the CSMS and get a connection URL and credentials.
- **Onboard it** — authenticate the connection, read and write its configuration, and
  move it from `Pending` to `Accepted`.
- **Attach a tariff** — energy, time, session and idle pricing, with per-session cost
  broken down into components.
- **Run remote commands** — `RemoteStartTransaction`, `Reset`, `TriggerMessage`,
  `ChangeConfiguration` and the rest, with real responses, failures and timeouts.
- **Watch the protocol** — a live frame log and a persisted, searchable history of every
  OCPP message in both directions.

## Stack

TypeScript end to end, in a pnpm workspace.

| Layer | Choice |
| --- | --- |
| Server | Fastify + pino, one process owning both listeners |
| OCPP | `ws` (`noServer: true`), validated with **Ajv against the official OCPP 1.6 JSON Schemas** |
| Live updates | SSE (`EventSource`) — the only WebSocket in the codebase is the OCPP one |
| Database | SQLite (WAL) + Drizzle ORM |
| Frontend | React 19 + Vite + Tailwind + shadcn/ui, TanStack Query / Table / Virtual |
| Tests | Vitest, Fastify `.inject()`, and a scripted fake charge point |

See [PLAN.md §3](./PLAN.md) for the rationale, including why not NestJS and why not a
second WebSocket.

## Ports

| Port | Purpose |
| --- | --- |
| `9000` | OCPP WebSocket — `ws://localhost:9000/ocpp16/<identity>` (`OCPP_PORT`) |
| `3001` | Operator REST API + `GET /api/events` (SSE) |
| `3000` | Vite dev server (proxies `/api` to `3001`); absent in production |

## Testing against real chargers

Development is driven against the
[SAP e-mobility charging stations simulator](https://github.com/SAP/e-mobility-charging-stations-simulator),
which provides a fleet of OCPP 1.6-J stations. The simulator is a read-only fixture here:
nothing in it is edited. Its pristine default supervision URL is
`ws://localhost:8010/OCPP16/5be7fb271014d90008992f06`, so

```sh
OCPP_PORT=8010 pnpm dev:server
```

is enough for its stations to connect. The base-path match is case-insensitive and the hex
segment before the identity is carried as `connection.extra`.

A scripted fake charge point lives in `tests/fake-charge-point/` for deterministic tests
that do not need the simulator.

## Scope

Single-operator tool for exercising and understanding OCPP. Not a billing system — cost
is calculated and displayed, never charged. No roaming, no multi-tenancy, no payments.

## License

Not yet chosen.
