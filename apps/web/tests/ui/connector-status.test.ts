import { CONNECTOR_STATUSES } from '@turing/shared'
import { describe, expect, it } from 'vitest'

import { colourFor, labelFor } from '../../src/ui/connector-status.js'

describe('what colour a connector gets', () => {
  it('has a colour for every status the spec defines', () => {
    for (const status of CONNECTOR_STATUSES) {
      expect(colourFor(status)).not.toBe('')
    }
  })

  it('does not colour a faulted connector like a working one', () => {
    // The whole point of the chips is that a fault is visible without reading:
    // Faulted sharing Available's colour would hide exactly what they exist for.
    expect(colourFor('Faulted')).not.toBe(colourFor('Available'))
    expect(colourFor('Faulted')).not.toBe(colourFor('Charging'))
  })

  it('marks a fault in red and a charging connector in green', () => {
    expect(colourFor('Faulted')).toContain('red')
    expect(colourFor('Charging')).toContain('emerald')
  })

  it('distinguishes a connector that has reported nothing from one out of service', () => {
    // A row we created from the operator's expected count is not the same thing
    // as a socket the charger has told us is unavailable.
    expect(colourFor(null)).not.toBe(colourFor('Unavailable'))
    expect(labelFor(null)).not.toBe('Unavailable')
  })

  it('names a status as the charger reported it', () => {
    expect(labelFor('SuspendedEVSE')).toBe('SuspendedEVSE')
  })
})
