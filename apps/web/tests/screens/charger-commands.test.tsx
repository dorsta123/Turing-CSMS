import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type {
  ChargerRecord,
  CommandRecord,
  CommandResolution,
  ConfigKeyRecord,
} from '@turing/shared'
import { describe, expect, it, vi } from 'vitest'

import { callOf, jsonResponse, stubFetch } from '../helpers/fetch.js'
import { renderAt } from '../helpers/render.js'
import { aCharger } from '../helpers/records.js'
import { type FakeEventSource, fakeEventSource } from '../helpers/stream.js'

const detail = (charger: Partial<ChargerRecord> = {}, configKeys: ConfigKeyRecord[] = []) =>
  jsonResponse({ charger: aCharger(charger), connectors: [], configKeys })

const aCommand = (overrides: Partial<CommandRecord> = {}): CommandRecord => ({
  id: 7,
  chargerId: 1,
  action: 'GetConfiguration',
  requestPayload: '{}',
  status: 'Accepted',
  responsePayload: '{}',
  errorCode: null,
  errorDescription: null,
  createdAt: '2026-12-18T00:00:00.000Z',
  resolvedAt: '2026-12-18T00:00:00.040Z',
  durationMs: 40,
  approvedAt: null,
  approvedBy: null,
  fulfilledAt: null,
  ocppTransactionId: null,
  ...overrides,
})

const resolved = (
  stream: FakeEventSource,
  commandId = 7,
  status: CommandResolution = 'Accepted'
) =>
  act(() =>
    void stream.emit({
      type: 'command.resolved',
      at: '2026-12-18T00:00:00.040Z',
      commandId,
      chargerId: 1,
      action: 'GetConfiguration',
      status,
      durationMs: 40,
    })
  )


const openCommands = async (...after: Response[]) => {
  const stream = fakeEventSource()
  const fetchMock = stubFetch(detail(), ...after, detail())
  renderAt('/chargers/CS-1/commands', { stream })
  await screen.findByRole('region', { name: 'Get configuration' })
  return { stream, fetchMock }
}

const reportedKey = (key: string, value: string, readonly = false): ConfigKeyRecord => ({
  chargerId: 1, key, value, readonly, readAt: '2026-12-18T00:00:00.000Z',
})

const openWith = async (charger: Partial<ChargerRecord>, keys: ConfigKeyRecord[], ...after: Response[]) => {
  const stream = fakeEventSource()
  const fetchMock = stubFetch(detail(charger, keys), ...after, detail(charger, keys))
  renderAt('/chargers/CS-1/commands', { stream })
  await screen.findByRole('region', { name: 'Get configuration' })
  return { stream, fetchMock }
}

const bodyOf = (fetchMock: ReturnType<typeof stubFetch>, index = 1) =>
  JSON.parse(String(callOf(fetchMock, index).init.body)) as unknown

describe('the commands on the tab', () => {
  it('has one card per command', async () => {
    await openCommands()
    const commands = within(screen.getByRole('region', { name: 'Remote commands' }))
    for (const name of ['Get configuration', 'Change configuration', 'Trigger message']) {
      expect(commands.getByRole('region', { name })).toBeInTheDocument()
    }
  })
})

describe('get configuration', () => {
  const get = () => within(screen.getByRole('region', { name: 'Get configuration' }))
  const keyBox = (key: string) => get().getByRole('checkbox', { name: new RegExp(`^${key} `) })
  const results = () => within(get().getByRole('group', { name: 'Reported values' }))

  it('offers the three keys, each with what it is for, all ticked', async () => {
    await openCommands()
    expect(get().getAllByRole('checkbox')).toHaveLength(3)
    expect(get().getByRole('checkbox', { name: 'HeartbeatInterval How often the charger sends a Heartbeat' }))
      .toBeChecked()
    expect(keyBox('MeterValueSampleInterval')).toBeChecked()
    expect(keyBox('MeterValuesSampledData')).toBeChecked()
  })

  it('asks for every ticked key in one call', async () => {
    const user = userEvent.setup()
    const { fetchMock } = await openCommands(jsonResponse({ commandId: 7 }, 202))
    await user.click(get().getByRole('button', { name: 'Get' }))
    expect(callOf(fetchMock, 1).url).toBe('/api/chargers/CS-1/commands')
    expect(bodyOf(fetchMock)).toEqual({
      action: 'GetConfiguration',
      payload: { key: ['HeartbeatInterval', 'MeterValueSampleInterval', 'MeterValuesSampledData'] },
    })
  })

  it('asks only for the keys left ticked', async () => {
    const user = userEvent.setup()
    const { fetchMock } = await openCommands(jsonResponse({ commandId: 7 }, 202))
    await user.click(keyBox('HeartbeatInterval'))
    await user.click(keyBox('MeterValuesSampledData'))
    await user.click(get().getByRole('button', { name: 'Get' }))
    expect(bodyOf(fetchMock)).toEqual({
      action: 'GetConfiguration',
      payload: { key: ['MeterValueSampleInterval'] },
    })
  })

  it('will not ask for nothing', async () => {
    const user = userEvent.setup()
    await openCommands()
    for (const key of ['HeartbeatInterval', 'MeterValueSampleInterval', 'MeterValuesSampledData']) {
      await user.click(keyBox(key))
    }
    expect(get().getByRole('button', { name: 'Get' })).toBeDisabled()
    expect(get().getByText('Choose at least one key.')).toBeInTheDocument()
  })

  it('waits for the charger, then shows each key’s value', async () => {
    const user = userEvent.setup()
    const { stream, fetchMock } = await openCommands(
      jsonResponse({ commandId: 7 }, 202),
      jsonResponse({
        command: aCommand({
          responsePayload: JSON.stringify({
            configurationKey: [
              { key: 'HeartbeatInterval', value: '30', readonly: false },
              { key: 'MeterValueSampleInterval', value: '0', readonly: false },
              { key: 'MeterValuesSampledData', value: 'Energy.Active.Import.Register,SoC', readonly: false },
            ],
          }),
        }),
      })
    )

    await user.click(get().getByRole('button', { name: 'Get' }))
    expect(await get().findByText('Waiting for the charger to answer…')).toBeInTheDocument()
    expect(get().getByRole('button', { name: 'Get' })).toBeDisabled()

    resolved(stream)

    expect(await get().findByText('The charger reported all 3 values.')).toBeInTheDocument()
    expect(callOf(fetchMock, 2).url).toBe('/api/commands/7')
    expect(results().getByText('HeartbeatInterval').nextElementSibling).toHaveTextContent('30 s')
    expect(results().getByText('MeterValueSampleInterval').nextElementSibling)
      .toHaveTextContent('0 s (no sampled meter values)')
    expect(results().getByText('MeterValuesSampledData').nextElementSibling)
      .toHaveTextContent('Energy.Active.Import.Register, SoC')
  })

  it('says which keys the charger does not know', async () => {
    const user = userEvent.setup()
    const { stream } = await openCommands(
      jsonResponse({ commandId: 7 }, 202),
      jsonResponse({
        command: aCommand({
          responsePayload: JSON.stringify({
            configurationKey: [{ key: 'HeartbeatInterval', value: '30' }],
            unknownKey: ['MeterValueSampleInterval', 'MeterValuesSampledData'],
          }),
        }),
      })
    )
    await user.click(get().getByRole('button', { name: 'Get' }))
    await get().findByText('Waiting for the charger to answer…')
    resolved(stream)

    expect(await get().findByText('The charger reported 1 of 3 values.')).toBeInTheDocument()
    expect(results().getByText('MeterValueSampleInterval').nextElementSibling)
      .toHaveTextContent('not known to this charger')
  })

  it('ignores the resolution of somebody else’s command', async () => {
    const user = userEvent.setup()
    const { stream } = await openCommands(jsonResponse({ commandId: 7 }, 202))
    await user.click(get().getByRole('button', { name: 'Get' }))
    await get().findByText('Waiting for the charger to answer…')
    resolved(stream, 99)
    expect(get().getByText('Waiting for the charger to answer…')).toBeInTheDocument()
  })

  it('follows a charger that answers before the request itself does', async () => {
    const user = userEvent.setup()
    const stream = fakeEventSource()
    let answerPost: ((response: Response) => void) | undefined
    const fetchMock = vi.fn<typeof fetch>()
    fetchMock
      .mockResolvedValueOnce(detail())
      .mockImplementationOnce(async () => new Promise<Response>(resolve => { answerPost = resolve }))
      .mockResolvedValueOnce(
        jsonResponse({
          command: aCommand({
            responsePayload: JSON.stringify({ configurationKey: [{ key: 'HeartbeatInterval', value: '45' }] }),
          }),
        })
      )
      .mockResolvedValue(detail())
    vi.stubGlobal('fetch', fetchMock)
    renderAt('/chargers/CS-1/commands', { stream })
    await screen.findByRole('region', { name: 'Get configuration' })
    await user.click(keyBox('MeterValueSampleInterval'))
    await user.click(keyBox('MeterValuesSampledData'))

    await user.click(get().getByRole('button', { name: 'Get' }))
    resolved(stream)
    await act(async () => answerPost?.(jsonResponse({ commandId: 7 }, 202)))

    expect(await get().findByText('The charger reported its value.')).toBeInTheDocument()
    expect(results().getByText('HeartbeatInterval').nextElementSibling).toHaveTextContent('45 s')
  })

  it('says when the charger never answered', async () => {
    const user = userEvent.setup()
    const { stream } = await openCommands(
      jsonResponse({ commandId: 7 }, 202),
      jsonResponse({ command: aCommand({ status: 'TimedOut', responsePayload: null, durationMs: 30_000 }) })
    )
    await user.click(get().getByRole('button', { name: 'Get' }))
    await get().findByText('Waiting for the charger to answer…')
    resolved(stream, 7, 'TimedOut')
    expect(await get().findByText('No answer from the charger within 30 s.')).toBeInTheDocument()
  })
})

describe('change configuration', () => {
  const change = () => within(screen.getByRole('region', { name: 'Change configuration' }))
  const pick = async (user: ReturnType<typeof userEvent.setup>, key: string) =>
    await user.click(change().getByRole('radio', { name: new RegExp(`^${key} `) }))
  const fact = (label: string) => change().getByText(label).nextElementSibling

  const answering = (status: string) =>
    jsonResponse({
      command: aCommand({ id: 8, action: 'ChangeConfiguration', responsePayload: JSON.stringify({ status }) }),
    })

  it('offers the three keys as a choice, HeartbeatInterval first', async () => {
    await openCommands()
    expect(change().getAllByRole('radio')).toHaveLength(3)
    expect(change().getByRole('radio', { name: /^HeartbeatInterval / })).toBeChecked()
  })

  describe('HeartbeatInterval', () => {
    it('shows what the CSMS expects and what the charger last reported', async () => {
      await openWith({ heartbeatIntervalS: 300 }, [reportedKey('HeartbeatInterval', '60')])
      expect(fact('CSMS expects')).toHaveTextContent('every 300 s')
      expect(fact('Charger last reported')).toHaveTextContent('60 s')
    })

    it('starts from the interval the CSMS expects', async () => {
      await openCommands()
      expect(change().getByRole('spinbutton', { name: 'New value' })).toHaveValue(300)
    })

    it('sends the new interval', async () => {
      const user = userEvent.setup()
      const { fetchMock } = await openCommands(jsonResponse({ commandId: 8 }, 202))
      await user.clear(change().getByRole('spinbutton'))
      await user.type(change().getByRole('spinbutton'), '60')
      await user.click(change().getByRole('button', { name: 'Set' }))
      expect(bodyOf(fetchMock)).toEqual({
        action: 'ChangeConfiguration',
        payload: { key: 'HeartbeatInterval', value: '60' },
      })
    })

    it.each([
      ['Accepted', 'Accepted. The charger now heartbeats every 60 s.'],
      ['RebootRequired', /takes effect only after the charger reboots/],
      ['Rejected', 'Rejected by the charger.'],
      ['NotSupported', 'The charger does not support changing HeartbeatInterval.'],
    ])('reports %s in plain words', async (status, words) => {
      const user = userEvent.setup()
      const { stream } = await openCommands(jsonResponse({ commandId: 8 }, 202), answering(status))
      await user.clear(change().getByRole('spinbutton'))
      await user.type(change().getByRole('spinbutton'), '60')
      await user.click(change().getByRole('button', { name: 'Set' }))
      await change().findByText('Waiting for the charger to answer…')
      resolved(stream, 8)
      expect(await change().findByText(words)).toBeInTheDocument()
    })

    it.each(['9', '86401', '', '1.5'])('will not send %j', async typed => {
      const user = userEvent.setup()
      const { fetchMock } = await openCommands()
      await user.clear(change().getByRole('spinbutton'))
      if (typed !== '') await user.type(change().getByRole('spinbutton'), typed)
      expect(change().getByRole('button', { name: 'Set' })).toBeDisabled()
      expect(change().getByText('HeartbeatInterval must be a whole number of seconds from 10 to 86400.'))
        .toBeInTheDocument()
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })
  })

  describe('MeterValueSampleInterval', () => {
    it('starts from what the charger last reported, with no CSMS value beside it', async () => {
      const user = userEvent.setup()
      await openWith({}, [reportedKey('MeterValueSampleInterval', '30')])
      await pick(user, 'MeterValueSampleInterval')
      expect(change().getByRole('spinbutton', { name: 'New value' })).toHaveValue(30)
      expect(fact('Charger last reported')).toHaveTextContent('30 s')
      expect(change().queryByText('CSMS expects')).not.toBeInTheDocument()
    })

    it('accepts 0, and says what it means', async () => {
      const user = userEvent.setup()
      const { stream, fetchMock } = await openCommands(jsonResponse({ commandId: 8 }, 202), answering('Accepted'))
      await pick(user, 'MeterValueSampleInterval')
      await user.clear(change().getByRole('spinbutton'))
      await user.type(change().getByRole('spinbutton'), '0')
      await user.click(change().getByRole('button', { name: 'Set' }))
      expect(bodyOf(fetchMock)).toEqual({
        action: 'ChangeConfiguration',
        payload: { key: 'MeterValueSampleInterval', value: '0' },
      })
      await change().findByText('Waiting for the charger to answer…')
      resolved(stream, 8)
      expect(await change().findByText('Accepted. The charger now sends no sampled meter values.'))
        .toBeInTheDocument()
    })

    it.each(['86401', '2.5'])('will not send %j', async typed => {
      const user = userEvent.setup()
      await openCommands()
      await pick(user, 'MeterValueSampleInterval')
      await user.clear(change().getByRole('spinbutton'))
      await user.type(change().getByRole('spinbutton'), typed)
      expect(change().getByRole('button', { name: 'Set' })).toBeDisabled()
      expect(change().getByText(/must be a whole number of seconds from 0 to 86400/)).toBeInTheDocument()
    })
  })

  describe('MeterValuesSampledData', () => {
    const open = async (value: string, ...after: Response[]) => {
      const user = userEvent.setup()
      const opened = await openWith({}, [reportedKey('MeterValuesSampledData', value)], ...after)
      await pick(user, 'MeterValuesSampledData')
      return { user, ...opened }
    }

    it('offers every OCPP 1.6 measurand instead of a number, ticked as last reported', async () => {
      await open('Energy.Active.Import.Register,SoC')
      expect(change().queryByRole('spinbutton')).not.toBeInTheDocument()
      const measurands = within(change().getByRole('group', { name: 'Measurands' }))
      expect(measurands.getAllByRole('checkbox')).toHaveLength(22)
      expect(measurands.getByRole('checkbox', { name: 'SoC' })).toBeChecked()
      expect(measurands.getByRole('checkbox', { name: 'Energy.Active.Import.Register' })).toBeChecked()
      expect(measurands.getByRole('checkbox', { name: 'Voltage' })).not.toBeChecked()
    })

    it('sends what is ticked, in the spec’s order however it was ticked', async () => {
      const { user, fetchMock } = await open('SoC', jsonResponse({ commandId: 8 }, 202))
      await user.click(change().getByRole('checkbox', { name: 'Voltage' }))
      await user.click(change().getByRole('checkbox', { name: 'Current.Import' }))
      await user.click(change().getByRole('button', { name: 'Set' }))
      expect(bodyOf(fetchMock)).toEqual({
        action: 'ChangeConfiguration',
        payload: { key: 'MeterValuesSampledData', value: 'Current.Import,SoC,Voltage' },
      })
    })

    it('will not send an empty list', async () => {
      const { user } = await open('SoC')
      await user.click(change().getByRole('checkbox', { name: 'SoC' }))
      expect(change().getByRole('button', { name: 'Set' })).toBeDisabled()
      expect(change().getByText(/must list at least one measurand/)).toBeInTheDocument()
    })

    it('reports an accepted change as the measurands now sampled', async () => {
      const { user, stream } = await open('SoC', jsonResponse({ commandId: 8 }, 202), answering('Accepted'))
      await user.click(change().getByRole('checkbox', { name: 'Voltage' }))
      await user.click(change().getByRole('button', { name: 'Set' }))
      await change().findByText('Waiting for the charger to answer…')
      resolved(stream, 8)
      expect(await change().findByText('Accepted. The charger now samples SoC, Voltage.')).toBeInTheDocument()
    })

    it('shows a measurand it has no checkbox for in what the charger reported', async () => {
      await open('SoC,Vendor.Specific')
      expect(fact('Charger last reported')).toHaveTextContent('SoC, Vendor.Specific')
    })
  })

  it('keeps what was typed for each key when switching between them', async () => {
    const user = userEvent.setup()
    await openCommands()
    await user.clear(change().getByRole('spinbutton'))
    await user.type(change().getByRole('spinbutton'), '45')
    await pick(user, 'MeterValueSampleInterval')
    expect(change().getByRole('spinbutton')).toHaveValue(60)
    await pick(user, 'HeartbeatInterval')
    expect(change().getByRole('spinbutton')).toHaveValue(45)
  })

  it('says when a key is read-only on this charger', async () => {
    await openWith({}, [reportedKey('HeartbeatInterval', '60', true)])
    expect(change().getByText('read-only on this charger')).toBeInTheDocument()
  })

  it('shows the server’s refusal', async () => {
    const user = userEvent.setup()
    await openCommands(jsonResponse({ error: "'CS-1' is not connected" }, 409))
    await user.click(change().getByRole('button', { name: 'Set' }))
    expect(await change().findByText("'CS-1' is not connected")).toBeInTheDocument()
  })
})

describe('triggering a message', () => {
  const trigger = () => within(screen.getByRole('region', { name: 'Trigger message' }))

  const inbound = (stream: FakeEventSource, action: string, identity = 'CS-1') =>
    act(() =>
      void stream.emit({
        type: 'ocpp.message',
        at: '2026-12-18T00:00:01.000Z',
        identity,
        direction: 'in',
        raw: JSON.stringify([2, 'm-1', action, {}]),
        action,
      })
    )

  const answered = (status: string) =>
    jsonResponse({
      command: aCommand({ id: 9, action: 'TriggerMessage', responsePayload: JSON.stringify({ status }) }),
    })

  it('offers the four messages, each with what it is for', async () => {
    await openCommands()
    for (const [name, purpose] of [
      ['BootNotification', 'Send charger boot information'],
      ['Heartbeat', 'Send heartbeat'],
      ['StatusNotification', 'Report connector status'],
      ['MeterValues', 'Send meter readings'],
    ]) {
      expect(trigger().getByRole('radio', { name: `${name} ${purpose}` })).toBeInTheDocument()
    }
  })

  it('offers a connector only for the messages that report per connector', async () => {
    const user = userEvent.setup()
    await openCommands()
    // StatusNotification is the default.
    expect(trigger().getByRole('combobox', { name: 'Connector' })).toBeInTheDocument()
    await user.click(trigger().getByRole('radio', { name: /^MeterValues/ }))
    expect(trigger().getByRole('combobox', { name: 'Connector' })).toBeInTheDocument()
    await user.click(trigger().getByRole('radio', { name: /^Heartbeat/ }))
    expect(trigger().queryByRole('combobox', { name: 'Connector' })).not.toBeInTheDocument()
    await user.click(trigger().getByRole('radio', { name: /^BootNotification/ }))
    expect(trigger().queryByRole('combobox', { name: 'Connector' })).not.toBeInTheDocument()
  })

  it('sends the message and connector chosen', async () => {
    const user = userEvent.setup()
    const { fetchMock } = await openCommands(jsonResponse({ commandId: 9 }, 202))

    await user.click(trigger().getByRole('radio', { name: /^MeterValues/ }))
    await user.selectOptions(trigger().getByRole('combobox', { name: 'Connector' }), 'Connector 1')
    await user.click(trigger().getByRole('button', { name: 'Trigger' }))

    expect(JSON.parse(String(callOf(fetchMock, 1).init.body))).toEqual({
      action: 'TriggerMessage',
      payload: { requestedMessage: 'MeterValues', connectorId: 1 },
    })
  })

  it('names no connector unless one is chosen, and none for a Heartbeat', async () => {
    const user = userEvent.setup()
    const { fetchMock } = await openCommands(jsonResponse({ commandId: 9 }, 202))
    await user.selectOptions(trigger().getByRole('combobox', { name: 'Connector' }), 'Connector 1')
    await user.click(trigger().getByRole('radio', { name: /^Heartbeat/ }))
    await user.click(trigger().getByRole('button', { name: 'Trigger' }))
    expect(JSON.parse(String(callOf(fetchMock, 1).init.body)).payload).toEqual({
      requestedMessage: 'Heartbeat',
    })
  })

  it('shows the trigger accepted and the message arriving as two facts', async () => {
    const user = userEvent.setup()
    const { stream } = await openCommands(jsonResponse({ commandId: 9 }, 202), answered('Accepted'))

    await user.click(trigger().getByRole('button', { name: 'Trigger' }))
    await trigger().findByText('Waiting for the charger to answer…')
    resolved(stream, 9)

    expect(await trigger().findByText('Accepted. The charger agreed to send StatusNotification.'))
      .toBeInTheDocument()
    expect(trigger().getByRole('status')).toHaveTextContent('Waiting for the charger to send StatusNotification…')

    inbound(stream, 'StatusNotification')
    expect(trigger().getByRole('status')).toHaveTextContent('Received a StatusNotification from the charger.')
    inbound(stream, 'StatusNotification')
    expect(trigger().getByRole('status')).toHaveTextContent('Received 2 StatusNotification messages')
  })

  it('counts only that message, from this charger', async () => {
    const user = userEvent.setup()
    const { stream } = await openCommands(jsonResponse({ commandId: 9 }, 202), answered('Accepted'))
    await user.click(trigger().getByRole('button', { name: 'Trigger' }))
    await trigger().findByText('Waiting for the charger to answer…')
    resolved(stream, 9)
    await trigger().findByText(/Accepted/)

    inbound(stream, 'Heartbeat')
    inbound(stream, 'StatusNotification', 'CS-OTHER')

    expect(trigger().getByRole('status')).toHaveTextContent('Waiting for the charger to send StatusNotification…')
  })

  it.each([
    ['Rejected', 'Rejected by the charger.'],
    ['NotImplemented', 'The charger does not implement triggering StatusNotification.'],
  ])('reports %s, and waits for nothing', async (status, words) => {
    const user = userEvent.setup()
    const { stream } = await openCommands(jsonResponse({ commandId: 9 }, 202), answered(status))
    await user.click(trigger().getByRole('button', { name: 'Trigger' }))
    await trigger().findByText('Waiting for the charger to answer…')
    resolved(stream, 9)

    expect(await trigger().findByText(words)).toBeInTheDocument()
    expect(trigger().queryByRole('status')).not.toBeInTheDocument()
  })

  it('offers nothing to a charger that is not connected', async () => {
    stubFetch(detail({ connectionStatus: 'Offline' }))
    renderAt('/chargers/CS-1/commands', { stream: fakeEventSource() })
    await screen.findByRole('region', { name: 'Trigger message' })
    expect(trigger().getByRole('button', { name: 'Trigger' })).toBeDisabled()
  })
})


describe('a charger that is not connected', () => {
  it('is said once, and every command is disabled', async () => {
    stubFetch(detail({ connectionStatus: 'Offline' }))
    renderAt('/chargers/CS-1/commands', { stream: fakeEventSource() })
    await screen.findByRole('region', { name: 'Remote commands' })
    expect(screen.getAllByRole('note')).toHaveLength(1)
    const commands = within(screen.getByRole('region', { name: 'Remote commands' }))
    for (const button of commands.getAllByRole('button')) expect(button).toBeDisabled()
  })
})

describe('what the commands tab deliberately does not offer', () => {
  it('has no start or stop control, because those live on the Sessions tab', async () => {
    await openCommands()
    const commands = within(screen.getByRole('region', { name: 'Remote commands' }))

    // Starting and stopping a charge acts on something physically happening to
    // somebody's car. Keeping them beside the configuration commands would
    // train an operator to treat the two kinds of act alike.
    for (const name of ['Remote start transaction', 'Remote stop transaction']) {
      expect(commands.queryByRole('region', { name })).not.toBeInTheDocument()
    }
    expect(commands.queryByRole('button', { name: /start charge/i })).not.toBeInTheDocument()
    expect(commands.queryByRole('button', { name: /stop charge/i })).not.toBeInTheDocument()
  })
})
