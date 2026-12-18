import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { COPIED_MS, CopyButton } from '../../src/ui/CopyButton.js'

afterEach(() => {
  vi.useRealTimers()
})

describe('copying a value', () => {
  it('writes exactly the value it was given', async () => {
    const user = userEvent.setup()
    const copy = vi.fn(async () => undefined)
    render(<CopyButton value="the-key" label="Auth key" copy={copy} />)

    await user.click(screen.getByRole('button', { name: 'Copy Auth key' }))

    expect(copy).toHaveBeenCalledWith('the-key')
  })

  it('says it copied', async () => {
    const user = userEvent.setup()
    render(<CopyButton value="x" label="Auth key" copy={async () => undefined} />)

    await user.click(screen.getByRole('button', { name: 'Copy Auth key' }))

    expect(await screen.findByText('Copied')).toBeInTheDocument()
  })

  it('stops saying so after a moment', async () => {
    vi.useFakeTimers()
    render(<CopyButton value="x" label="Auth key" copy={async () => undefined} />)

    // fireEvent, not userEvent: user-event waits on its own timers between the
    // events it sends, and those are the timers this test has frozen.
    fireEvent.click(screen.getByRole('button', { name: 'Copy Auth key' }))
    // Flushed by hand rather than with findBy: Testing Library polls on a
    // timer, and under fake timers that poll never comes round.
    await act(async () => undefined)
    expect(screen.getByText('Copied')).toBeInTheDocument()

    act(() => vi.advanceTimersByTime(COPIED_MS))

    expect(screen.getByText('Copy')).toBeInTheDocument()
  })

  it('admits a failure rather than pretending', async () => {
    const user = userEvent.setup()
    // navigator.clipboard is undefined on any origin the browser does not
    // consider secure — a CSMS reached by IP address, for instance. An operator
    // shown a key once has to know the copy did not happen.
    const copy = vi.fn(async () => {
      throw new Error('no clipboard here')
    })
    render(<CopyButton value="x" label="Auth key" copy={copy} />)

    await user.click(screen.getByRole('button', { name: 'Copy Auth key' }))

    expect(await screen.findByText('Copy failed')).toBeInTheDocument()
  })

  it('reaches for the real clipboard when given no writer', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })

    render(<CopyButton value="the-key" label="Auth key" />)
    await user.click(screen.getByRole('button', { name: 'Copy Auth key' }))

    expect(writeText).toHaveBeenCalledWith('the-key')
  })
})
