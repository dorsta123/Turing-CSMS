import type { CsmsEvent, OcppMessageEvent } from '@turing/shared'
import { beforeEach, describe, expect, it } from 'vitest'

import { createEventBus } from '../../../apps/server/src/events/bus.js'
import {
  FRAMES_PER_SECOND,
  MAX_RAW_CHARS,
  publishFrames,
} from '../../../apps/server/src/events/frame-events.js'
import type { WireLogEntry, WireLogger } from '../../../apps/server/src/ocpp/wire-log.js'

let published: CsmsEvent[]
let logged: WireLogEntry[]
let clock: number
let bus: ReturnType<typeof createEventBus>

const START = Date.parse('2026-12-15T00:00:00.000Z')

beforeEach(() => {
  published = []
  logged = []
  clock = START
  // A bus per test: one shared across them accumulates a subscriber per test,
  // and every event then arrives as many times as tests have run.
  bus = createEventBus()
  bus.subscribe(event => published.push(event))
})

const sink: WireLogger = entry => logged.push(entry)

const frames = () => published.filter((e): e is OcppMessageEvent => e.type === 'ocpp.message')

const wrap = (framesPerSecond?: number, onThrottled?: (id: string, n: number) => void) =>
  publishFrames({ bus, now: () => new Date(clock), framesPerSecond, onThrottled }, sink)

const entry = (overrides: Partial<WireLogEntry> = {}): WireLogEntry => ({
  at: new Date(clock),
  identity: 'CS-1',
  direction: 'in',
  raw: '[2,"m1","Heartbeat",{}]',
  messageId: 'm1',
  action: 'Heartbeat',
  outcome: 'answered',
  ...overrides,
})

describe('publishing a frame', () => {
  it('publishes one event per frame', () => {
    wrap()(entry())
    expect(frames()).toHaveLength(1)
  })

  it('carries what crossed the wire', () => {
    wrap()(entry())
    expect(frames()[0]).toMatchObject({
      identity: 'CS-1',
      direction: 'in',
      raw: '[2,"m1","Heartbeat",{}]',
      messageId: 'm1',
      action: 'Heartbeat',
      outcome: 'answered',
    })
  })

  it('carries the time as a string, because it crosses the wire as JSON', () => {
    wrap()(entry())
    expect(frames()[0]?.at).toBe('2026-12-15T00:00:00.000Z')
  })

  it('carries a duration and a reason when there is one', () => {
    wrap()(entry({ direction: 'out', durationMs: 42, reason: 'nope' }))
    expect(frames()[0]).toMatchObject({ durationMs: 42, reason: 'nope' })
  })

  it('publishes both directions', () => {
    const log = wrap()
    log(entry({ direction: 'in' }))
    log(entry({ direction: 'out' }))
    expect(frames().map(f => f.direction)).toEqual(['in', 'out'])
  })

  it('still writes to the logger it wraps', () => {
    wrap()(entry())
    expect(logged).toHaveLength(1)
  })

  it('truncates raw text too long to be a log line', () => {
    wrap()(entry({ raw: 'x'.repeat(MAX_RAW_CHARS + 500) }))
    expect(frames()[0]?.raw).toHaveLength(MAX_RAW_CHARS + 1)
    expect(frames()[0]?.raw.endsWith('…')).toBe(true)
  })

  it('leaves raw text that fits exactly alone', () => {
    wrap()(entry({ raw: 'x'.repeat(MAX_RAW_CHARS) }))
    expect(frames()[0]?.raw).toBe('x'.repeat(MAX_RAW_CHARS))
  })
})

describe('the rate limit', () => {
  it('lets a charger through up to the limit', () => {
    const log = wrap()
    for (let n = 0; n < FRAMES_PER_SECOND; n += 1) log(entry())
    expect(frames()).toHaveLength(FRAMES_PER_SECOND)
  })

  it('suppresses what a charger sends past it', () => {
    // One charger stuck in a reconnect loop must not crowd the rest of the
    // fleet out of every open browser's log.
    const log = wrap()
    for (let n = 0; n < FRAMES_PER_SECOND + 10; n += 1) log(entry())
    expect(frames()).toHaveLength(FRAMES_PER_SECOND)
  })

  it('logs every frame regardless, because that record is the evidence', () => {
    const log = wrap()
    for (let n = 0; n < FRAMES_PER_SECOND + 10; n += 1) log(entry())
    expect(logged).toHaveLength(FRAMES_PER_SECOND + 10)
  })

  it('lets the charger through again in the next second', () => {
    const log = wrap()
    for (let n = 0; n < FRAMES_PER_SECOND + 5; n += 1) log(entry())
    clock += 1_000
    log(entry())
    expect(frames()).toHaveLength(FRAMES_PER_SECOND + 1)
  })

  it('does not reset early', () => {
    const log = wrap()
    for (let n = 0; n < FRAMES_PER_SECOND + 1; n += 1) log(entry())
    clock += 999
    log(entry())
    expect(frames()).toHaveLength(FRAMES_PER_SECOND)
  })

  it('budgets each charger separately', () => {
    // A noisy charger must not spend a quiet one's allowance.
    const log = wrap(2)
    log(entry({ identity: 'CS-loud' }))
    log(entry({ identity: 'CS-loud' }))
    log(entry({ identity: 'CS-loud' }))
    log(entry({ identity: 'CS-quiet' }))
    expect(frames().filter(f => f.identity === 'CS-loud')).toHaveLength(2)
    expect(frames().filter(f => f.identity === 'CS-quiet')).toHaveLength(1)
  })

  it('takes its own limit', () => {
    const log = wrap(1)
    log(entry())
    log(entry())
    expect(frames()).toHaveLength(1)
  })

  it('reports how many it suppressed, once the window turns over', () => {
    const suppressed: [string, number][] = []
    const log = wrap(2, (identity, n) => suppressed.push([identity, n]))
    for (let n = 0; n < 5; n += 1) log(entry())
    expect(suppressed).toEqual([])
    clock += 1_000
    log(entry())
    expect(suppressed).toEqual([['CS-1', 3]])
  })

  it('says nothing when it suppressed nothing', () => {
    const suppressed: unknown[] = []
    const log = wrap(5, (identity, n) => suppressed.push([identity, n]))
    log(entry())
    clock += 1_000
    log(entry())
    expect(suppressed).toEqual([])
  })

  it('counts each window separately', () => {
    const suppressed: number[] = []
    const log = wrap(1, (_identity, n) => suppressed.push(n))
    log(entry())
    log(entry())
    log(entry())
    clock += 1_000
    log(entry())
    log(entry())
    clock += 1_000
    log(entry())
    expect(suppressed).toEqual([2, 1])
  })
})
