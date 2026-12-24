import { fieldLabel, wire } from './styles.js'

export interface RadioCardOption<T extends string> {
  readonly value: T
  /** The wire name, shown as code: the key or action the charger knows. */
  readonly label: string
  /** What choosing it does, in the operator's words. */
  readonly description: string
}

/** Tailwind needs the whole class name in the source, so these are literal. */
const COLUMNS: Record<2 | 3, string> = {
  2: 'sm:grid-cols-2',
  3: 'sm:grid-cols-3',
}

/**
 * Pick one of a few named things, each with a line saying what it does.
 *
 * A radio group, not a `<select>`: the choices are few, and each needs its
 * explanation visible at the moment of choosing rather than one at a time.
 */
export const RadioCards = <T extends string>({
  legend,
  name,
  options,
  selected,
  onSelect,
  columns,
}: {
  legend: string
  /** Groups the inputs, so only one can be chosen; unique within the page. */
  name: string
  options: readonly RadioCardOption<T>[]
  selected: T
  onSelect: (value: T) => void
  columns: 2 | 3
}) => (
  <fieldset>
    <legend className={fieldLabel}>{legend}</legend>
    <div className={`mt-2 grid grid-cols-1 gap-2 ${COLUMNS[columns]}`}>
      {options.map(option => (
        <label
          key={option.value}
          className={`flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 ${
            selected === option.value ? 'border-neutral-900' : 'border-neutral-200 hover:border-neutral-300'
          }`}
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={selected === option.value}
            onChange={() => onSelect(option.value)}
            className="mt-1"
          />
          <span>
            <span className={`block ${wire} text-neutral-900`}>{option.label}</span>
            <span className="block text-xs text-neutral-500">{option.description}</span>
          </span>
        </label>
      ))}
    </div>
  </fieldset>
)
