import '@testing-library/jest-dom/vitest'

import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Testing Library only unmounts automatically when Vitest's globals are on,
// and they are off here: a test that forgets this leaves its tree in the
// document and the next query finds two of everything.
afterEach(() => {
  cleanup()
})
