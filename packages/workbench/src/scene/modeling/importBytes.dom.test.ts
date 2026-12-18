/** @jest-environment jsdom */
import {byteString} from './importBytes'

test('legacy byte strings round-trip across chunk boundaries without TextDecoder', () => {
  expect(typeof TextDecoder).toBe('undefined')
  const bytes = Uint8Array.from({length: 16385}, (_, i) => i % 256)
  for (const base of [0, 256] as const) {
    const text = byteString(bytes, base)
    expect(text.length).toBe(bytes.length)
    expect(bytes.every((byte, i) => text.charCodeAt(i) === byte + base)).toBe(
      true,
    )
  }
})
