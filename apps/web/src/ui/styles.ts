/**
 * The few Tailwind phrases this app repeats, named once.
 *
 * Not a component library and not an abstraction: they are strings, composed at
 * the point of use with whatever else a place needs. The reason to name them is
 * that a button's padding and a card's border appearing in forty files is how a
 * UI stops looking like one thing, and a find-and-replace across class strings
 * is not a refactor anyone can check.
 *
 * Anything used once stays inline where it is used.
 */

export const card = 'rounded-lg border border-neutral-200 bg-white'

export const pageTitle = 'text-xl font-semibold tracking-tight text-neutral-900'

export const subtle = 'text-sm text-neutral-500'

/** A label above a value, as the detail screens and cards use it. */
export const fieldLabel = 'text-xs font-medium uppercase tracking-wide text-neutral-500'

const buttonBase =
  'inline-flex items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium ' +
  'transition-colors disabled:cursor-not-allowed disabled:opacity-50'

/** The action a screen exists to perform. One per screen, at most. */
export const buttonPrimary = `${buttonBase} bg-neutral-900 text-white hover:bg-neutral-700`

export const buttonQuiet =
  `${buttonBase} border border-neutral-300 text-neutral-700 hover:bg-neutral-50`

/** Refusing, deleting, or anything else that cannot be undone by repeating it. */
export const buttonDanger = `${buttonBase} bg-red-600 text-white hover:bg-red-500`

export const input =
  'w-full rounded-md border border-neutral-300 px-3 py-1.5 text-sm ' +
  'focus:border-neutral-500 focus:outline-none'

/** Monospace, for anything that came off the wire: identities, keys, JSON. */
export const wire = 'font-mono text-xs'
