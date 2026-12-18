import { useState } from 'react'

import { buttonQuiet } from './styles.js'

/** How long the button admits it has copied something. */
export const COPIED_MS = 1_500

export interface CopyButtonProps {
  readonly value: string
  readonly label: string
  /** Overridable: jsdom has no clipboard, and neither does an insecure origin. */
  readonly copy?: (text: string) => Promise<void>
}

/**
 * Copy one value, and say whether it worked.
 *
 * The failure case is not decoration: `navigator.clipboard` is undefined on any
 * origin the browser does not consider secure, which includes a CSMS reached by
 * IP address on a site network. An operator who has just been shown a key once
 * needs to know the copy did not happen, because the alternative is pasting an
 * empty string into a charger and wondering why it cannot connect.
 */
export const CopyButton = ({ value, label, copy }: CopyButtonProps) => {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')

  const onClick = (): void => {
    const write = copy ?? (async (text: string) => navigator.clipboard.writeText(text))
    void Promise.resolve()
      .then(async () => write(value))
      .then(
        () => {
          setState('copied')
          setTimeout(() => setState('idle'), COPIED_MS)
        },
        () => setState('failed')
      )
  }

  return (
    <button type="button" className={buttonQuiet} onClick={onClick} aria-label={`Copy ${label}`}>
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy'}
    </button>
  )
}
