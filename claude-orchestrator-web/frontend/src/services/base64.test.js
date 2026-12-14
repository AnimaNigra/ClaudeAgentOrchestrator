import { describe, it, expect } from 'vitest'
import { decodeBase64 } from './base64.js'

const encode = text => Buffer.from(text, 'utf8').toString('base64')

describe('decodeBase64', () => {
  it('vrátí bajty UTF-8 i pro diakritiku, emoji a ANSI sekvence', () => {
    const text = '\x1b[38;2;200;0;0mŽluťoučký kůň ✻ 🚀\x1b[0m\r\n'
    const bytes = decodeBase64(encode(text))
    expect(bytes).toBeInstanceOf(Uint8Array)
    expect(new TextDecoder().decode(bytes)).toBe(text)
  })

  it('zachová všech 256 hodnot bajtu', () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i)
    expect(Array.from(decodeBase64(Buffer.from(all).toString('base64')))).toEqual(Array.from(all))
  })

  it('prázdný vstup = prázdné pole', () => {
    expect(decodeBase64('')).toEqual(new Uint8Array(0))
  })
})
