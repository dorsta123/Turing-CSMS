import type { CsmsEvent } from '@turing/shared'
import { describe, expect, it } from 'vitest'

import { LOG_CAPACITY, appendEvent, emptyLog, formatRaw } from '../../src/charger/frames.js'

const aFrame = (overrides: Partial<Extract<CsmsEvent, { type: 'ocpp.message' }>> = {}): CsmsEvent => ({
  type: 'ocpp.message',
  at: '2026-12-15T12:00:00.000Z',
  identity: 'CS-1',
  direction: 'in',
  raw: '[2,"1","Heartbeat",{}]',
  ...overrides,
})

const add = (events: CsmsEvent[], identity = 'CS-1') =>
  events.reduce((log, event) => appendEvent(log, identity, event), emptyLog())

describe('what goes in the log', () => {
  it('starts empty', () => {
    expect(emptyLog().entries).toEqual([])
  })

  it('keeps this charger’s frames', () => {
    const log = add([aFrame()])
    expect(log.entries).toHaveLength(1)
    expect(log.entries[0]?.kind).toBe('frame')
  })

  it('ignores another charger’s frames', () => {
    const log = add([aFrame({ identity: 'CS-2' })])
    expect(log.entries).toEqual([])
  })

  it('ignores everything that is not a frame', () => {
    const log = add([
      { type: 'charger.connected', at: 'now', chargerId: 1, identity: 'CS-1' },
      { type: 'charger.updated', at: 'now', charger: { identity: 'CS-1' } as never },
      {
        type: 'connector.status_changed',
        at: 'now',
        chargerId: 1,
        identity: 'CS-1',
        connectorNumber: 1,
        status: 'Charging',
        errorCode: 'NoError',
      },
    ])
    expect(log.entries).toEqual([])
  })

  it('keeps a lag notice, even though it names no charger', () => {
    // A gap in the stream is a gap in this log, and a log that silently skips
    // lines is worse than one that admits it.
    const log = add([{ type: 'stream.lagged', at: 'now', dropped: 7 }])
    expect(log.entries[0]).toMatchObject({ kind: 'gap', dropped: 7 })
  })

  it('returns the log it was given when nothing applies', () => {
    const before = add([aFrame()])
    const after = appendEvent(before, 'CS-1', aFrame({ identity: 'CS-OTHER' }))
    expect(after).toBe(before)
  })
})

describe('the order and the size of the log', () => {
  it('puts the newest first', () => {
    const log = add([aFrame({ action: 'BootNotification' }), aFrame({ action: 'Heartbeat' })])
    expect(log.entries.map(entry => (entry.kind === 'frame' ? entry.event.action : 'gap'))).toEqual([
      'Heartbeat',
      'BootNotification',
    ])
  })

  const actions = (log: ReturnType<typeof add>) =>
    log.entries.map(entry => (entry.kind === 'frame' ? entry.event.action : 'gap'))

  it('sorts by the frame’s own time, not by when it arrived', () => {
    const log = add([
      aFrame({ action: 'B', at: '2026-12-15T12:00:00.200Z' }),
      aFrame({ action: 'A', at: '2026-12-15T12:00:00.100Z' }),
      aFrame({ action: 'C', at: '2026-12-15T12:00:00.300Z' }),
    ])
    expect(actions(log)).toEqual(['C', 'B', 'A'])
  })

  it('keeps arrival order between frames with the same time, latest above', () => {
    const at = '2026-12-15T12:00:00.000Z'
    const log = add([aFrame({ action: 'first', at }), aFrame({ action: 'second', at })])
    expect(actions(log)).toEqual(['second', 'first'])
  })

  it('places a lag notice by its time among the frames', () => {
    const log = add([
      aFrame({ action: 'A', at: '2026-12-15T12:00:01.000Z' }),
      aFrame({ action: 'C', at: '2026-12-15T12:00:03.000Z' }),
      { type: 'stream.lagged', at: '2026-12-15T12:00:02.000Z', dropped: 3 },
    ])
    expect(actions(log)).toEqual(['C', 'gap', 'A'])
  })

  it('puts a frame with an unreadable time on top, where arrival order would', () => {
    const log = add([
      aFrame({ action: 'A', at: '2026-12-15T12:00:01.000Z' }),
      aFrame({ action: 'odd', at: 'not a time' }),
    ])
    expect(actions(log)).toEqual(['odd', 'A'])
  })

  it('forgets the oldest by time once full, however late it arrived', () => {
    const fill = Array.from({ length: LOG_CAPACITY }, (_unused, index) =>
      aFrame({ action: `F${index}`, at: `2026-12-15T13:00:00.${String(index).padStart(3, '0')}Z` })
    )
    const log = add([...fill, aFrame({ action: 'ancient', at: '2026-12-15T11:00:00.000Z' })])
    expect(log.entries).toHaveLength(LOG_CAPACITY)
    expect(actions(log)).not.toContain('ancient')
  })

  it('gives every line its own id, so two identical frames are two lines', () => {
    const log = add([aFrame(), aFrame()])
    expect(log.entries[0]?.id).not.toBe(log.entries[1]?.id)
  })

  it('forgets the oldest once it is full', () => {
    const many = Array.from({ length: LOG_CAPACITY + 10 }, (_unused, index) =>
      aFrame({ action: `Action${index}` })
    )
    const log = add(many)

    expect(log.entries).toHaveLength(LOG_CAPACITY)
    const first = log.entries[0]
    expect(first?.kind === 'frame' ? first.event.action : undefined).toBe(
      `Action${LOG_CAPACITY + 9}`
    )
  })

  it('keeps counting ids past the capacity', () => {
    const log = add(Array.from({ length: LOG_CAPACITY + 5 }, () => aFrame()))
    expect(log.nextId).toBe(LOG_CAPACITY + 6)
  })
})

describe('showing a frame’s JSON', () => {
  it('pretty-prints it', () => {
    expect(formatRaw('[2,"1","Heartbeat",{}]')).toBe('[\n  2,\n  "1",\n  "Heartbeat",\n  {}\n]')
  })

  it('shows a truncated frame as it came', () => {
    // The server cuts anything past 4 KiB with an ellipsis, so a long frame is
    // invalid JSON by design. Most of a frame is still worth showing.
    expect(formatRaw('[2,"1","DataTransfer",{"data":"aaa…')).toBe('[2,"1","DataTransfer",{"data":"aaa…')
  })
})
