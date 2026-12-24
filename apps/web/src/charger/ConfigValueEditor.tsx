import { MEASURANDS } from '@turing/shared'

import { fieldLabel, input, subtle, wire } from '../ui/styles.js'
import type { Editor } from './config-keys.js'

const VALUE_INPUT_ID = 'change-configuration-value'

const SecondsEditor = ({
  editor,
  value,
  onChange,
  invalid,
}: {
  editor: Extract<Editor, { kind: 'seconds' }>
  value: string
  onChange: (value: string) => void
  invalid: boolean
}) => (
  <div>
    <label htmlFor={VALUE_INPUT_ID} className={fieldLabel}>
      New value
    </label>
    <p className={subtle}>
      In seconds, {editor.min}–{editor.max}.
    </p>
    <input
      id={VALUE_INPUT_ID}
      type="number"
      inputMode="numeric"
      min={editor.min}
      max={editor.max}
      step={1}
      className={`${input} mt-1 max-w-36`}
      value={value}
      onChange={event => onChange(event.target.value)}
      aria-invalid={invalid}
    />
  </div>
)

const MeasurandsEditor = ({
  value,
  onChange,
}: {
  value: string
  onChange: (value: string) => void
}) => {
  const chosen = new Set(value === '' ? [] : value.split(','))
  // Rebuilt in the spec's order whatever order they were ticked in, so the
  // same choice is always the same string.
  const toggle = (measurand: string) => {
    const next = new Set(chosen)
    if (next.has(measurand)) next.delete(measurand)
    else next.add(measurand)
    onChange(MEASURANDS.filter(m => next.has(m)).join(','))
  }
  return (
    <fieldset>
      <legend className={fieldLabel}>Measurands</legend>
      <div className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
        {MEASURANDS.map(measurand => (
          <label key={measurand} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={chosen.has(measurand)} onChange={() => toggle(measurand)} />
            <span className={wire}>{measurand}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** The editor follows the key: seconds for the intervals, a checklist for the
 * sampled measurands. One value either way, as the wire carries it. */
export const ConfigValueEditor = ({
  editor,
  value,
  onChange,
  invalid,
}: {
  editor: Editor
  value: string
  onChange: (value: string) => void
  invalid: boolean
}) =>
  editor.kind === 'seconds' ? (
    <SecondsEditor editor={editor} value={value} onChange={onChange} invalid={invalid} />
  ) : (
    <MeasurandsEditor value={value} onChange={onChange} />
  )
