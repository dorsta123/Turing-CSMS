import { describe, expect, it } from 'vitest'

import { exactTime, timeAgo } from '../../src/ui/time.js'

const NOW = new Date('2026-12-15T12:00:00.000Z')
const agoBy = (seconds: number): string =>
  new Date(NOW.getTime() - seconds * 1000).toISOString()

describe('how long ago', () => {
  it('says never when nothing has been heard', () => {
    expect(timeAgo(null, NOW)).toBe('never')
  })

  it('rounds the last few seconds away', () => {
    expect(timeAgo(agoBy(0), NOW)).toBe('just now')
    expect(timeAgo(agoBy(9), NOW)).toBe('just now')
  })

  it('counts seconds up to a minute', () => {
    expect(timeAgo(agoBy(10), NOW)).toBe('10s ago')
    expect(timeAgo(agoBy(59), NOW)).toBe('59s ago')
  })

  it('counts minutes up to an hour', () => {
    expect(timeAgo(agoBy(60), NOW)).toBe('1m ago')
    expect(timeAgo(agoBy(3_599), NOW)).toBe('59m ago')
  })

  it('counts hours up to a day', () => {
    expect(timeAgo(agoBy(3_600), NOW)).toBe('1h ago')
    expect(timeAgo(agoBy(86_399), NOW)).toBe('23h ago')
  })

  it('gives a date once the elapsed time has stopped being the useful part', () => {
    expect(timeAgo(agoBy(86_400), NOW)).toBe('2026-12-14')
    expect(timeAgo('2026-01-02T03:04:05.000Z', NOW)).toBe('2026-01-02')
  })

  it('does not report a charger as last seen in the future', () => {
    // A charger's own clock may be ahead of ours, and §6.2 keeps its timestamp.
    expect(timeAgo(new Date(NOW.getTime() + 300_000).toISOString(), NOW)).toBe('just now')
  })
})

describe('the exact time', () => {
  it('spells out a timestamp in UTC', () => {
    expect(exactTime('2026-12-15T12:00:00.000Z')).toBe('2026-12-15 12:00:00Z')
  })

  it('says never when there is none', () => {
    expect(exactTime(null)).toBe('never')
  })
})
