// Import before anything that loads jose, to sign and check real tokens in
// these jsdom tests: jose wants a Uint8Array of the page's kind, and Node's
// TextEncoder returns one of Node's.
import { vi } from 'vitest'

vi.stubGlobal(
  'TextEncoder',
  class {
    encode(text = '') {
      return Uint8Array.from(Buffer.from(text))
    }
  }
)
