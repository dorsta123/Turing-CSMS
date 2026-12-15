import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { Settings } from '../../src/screens/Settings.js'
import { callOf, jsonResponse, stubFetch, stubPendingFetch } from '../helpers/fetch.js'
import { render } from '../helpers/render.js'

const theToggle = async (): Promise<HTMLInputElement> =>
  (await screen.findByRole('checkbox', {
    name: /Accept chargers we do not know/,
  })) as HTMLInputElement

describe('the settings screen', () => {
  it('shows what the server has set', async () => {
    stubFetch(jsonResponse({ allowUnknownChargers: true }))
    render(<Settings />)
    await waitFor(async () => expect(await theToggle()).toBeChecked())
  })

  it('shows a setting that is off as off', async () => {
    stubFetch(jsonResponse({ allowUnknownChargers: false }))
    render(<Settings />)
    const toggle = await theToggle()
    await waitFor(() => expect(toggle).toBeEnabled())
    expect(toggle).not.toBeChecked()
  })

  it('cannot be touched before the server has answered', async () => {
    stubPendingFetch()
    render(<Settings />)
    expect(await theToggle()).toBeDisabled()
  })

  it('shows nothing as set while it is still asking', async () => {
    stubPendingFetch()
    render(<Settings />)
    // Unchecked, not checked: a box that defaulted to on would be claiming a
    // setting is enabled before anyone has said whether it is.
    expect(await theToggle()).not.toBeChecked()
  })

  it('can turn the setting off again', async () => {
    const user = userEvent.setup()
    const fetchMock = stubFetch(
      jsonResponse({ allowUnknownChargers: true }),
      jsonResponse({ allowUnknownChargers: false })
    )
    render(<Settings />)
    const toggle = await theToggle()
    await waitFor(() => expect(toggle).toBeChecked())

    await user.click(toggle)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(JSON.parse(String(callOf(fetchMock, 1).init.body))).toEqual({
      allowUnknownChargers: false,
    })
    await waitFor(() => expect(toggle).not.toBeChecked())
  })

  it('writes the change', async () => {
    const user = userEvent.setup()
    const fetchMock = stubFetch(
      jsonResponse({ allowUnknownChargers: false }),
      jsonResponse({ allowUnknownChargers: true })
    )
    render(<Settings />)
    const toggle = await theToggle()
    await waitFor(() => expect(toggle).toBeEnabled())

    await user.click(toggle)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    const { url, init } = callOf(fetchMock, 1)
    expect(url).toBe('/api/settings')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(String(init.body))).toEqual({ allowUnknownChargers: true })
  })

  it('shows the setting as changed once the server says it is', async () => {
    const user = userEvent.setup()
    stubFetch(
      jsonResponse({ allowUnknownChargers: false }),
      jsonResponse({ allowUnknownChargers: true })
    )
    render(<Settings />)
    const toggle = await theToggle()
    await waitFor(() => expect(toggle).toBeEnabled())

    await user.click(toggle)

    await waitFor(() => expect(toggle).toBeChecked())
  })

  it('does not show a change the server refused', async () => {
    const user = userEvent.setup()
    stubFetch(
      jsonResponse({ allowUnknownChargers: false }),
      jsonResponse({ error: 'those are not settings that can be changed' }, 400)
    )
    render(<Settings />)
    const toggle = await theToggle()
    await waitFor(() => expect(toggle).toBeEnabled())

    await user.click(toggle)

    // The box reports what is set, not what was asked for: a box that moved and
    // then failed to save would be showing a setting that is not set.
    expect(
      await screen.findByText('those are not settings that can be changed')
    ).toBeInTheDocument()
    expect(toggle).not.toBeChecked()
  })

  it('reports a failure to read the settings at all', async () => {
    stubFetch(jsonResponse({ error: 'the server answered 500 and nothing we could read' }, 500))
    render(<Settings />)
    expect(await screen.findByText(/nothing we could read/)).toBeInTheDocument()
  })
})
