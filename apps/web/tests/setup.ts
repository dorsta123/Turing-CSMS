import '@testing-library/jest-dom/vitest'

import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// jsdom installs its own AbortController, but not its own Request, so the app
// gets Node's Request with jsdom's signals. Node 26 refuses a signal that is not
// its own ("Expected signal to be an instance of AbortSignal"), which breaks
// every react-router navigation in a test — it builds a Request for each one.
// The signal only cancels a navigation overtaken by another, which no test here
// relies on, so a refused one is dropped rather than bridged.
//
// Asked of Request itself rather than tested with instanceof: under jsdom even
// a Request's own signal is built from jsdom's AbortController, so no class
// reachable from here is the one Node checks against. Node 22 accepts these
// signals, and then nothing is dropped.
const NativeRequest = globalThis.Request
const nodeAccepts = (signal: AbortSignal): boolean => {
  try {
    new NativeRequest('http://localhost/', { signal })
    return true
  } catch {
    return false
  }
}
globalThis.Request = class extends NativeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    const refused = init?.signal != null && !nodeAccepts(init.signal)
    super(input, refused ? { ...init, signal: undefined } : init)
  }
}

// Testing Library only unmounts automatically when Vitest's globals are on,
// and they are off here: a test that forgets this leaves its tree in the
// document and the next query finds two of everything.
afterEach(() => {
  cleanup()
})
