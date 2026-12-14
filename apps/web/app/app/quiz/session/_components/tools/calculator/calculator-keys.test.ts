import { describe, expect, it } from 'vitest'
import { KEYS, keyToAction } from './calculator-keys'

const ev = (key: string, mods: Partial<KeyboardEventInit> = {}) =>
  new KeyboardEvent('keydown', { key, ...mods })

describe('keyToAction', () => {
  it.each(['0', '1', '5', '9'])('inserts the digit %s', (d) => {
    expect(keyToAction(ev(d))).toEqual({ type: 'insert', text: d })
  })

  it.each(['+', '-', '*', '/', '(', ')', '^', '.'])('inserts the typed symbol %s', (k) => {
    expect(keyToAction(ev(k))).toMatchObject({ type: 'insert' })
  })

  it('inserts a decimal point for the comma key', () => {
    expect(keyToAction(ev(','))).toEqual({ type: 'insert', text: '.' })
  })

  it.each(['Enter', '='])('evaluates on %s', (k) => {
    expect(keyToAction(ev(k))).toEqual({ type: 'equals' })
  })

  it('deletes one token on Backspace', () => {
    expect(keyToAction(ev('Backspace'))).toEqual({ type: 'delete' })
  })

  it('clears everything on Delete', () => {
    expect(keyToAction(ev('Delete'))).toEqual({ type: 'clear' })
  })

  it.each(['Control', 'Meta', 'Alt'])('ignores a digit typed with %s held', (mod) => {
    const init = { ctrlKey: mod === 'Control', metaKey: mod === 'Meta', altKey: mod === 'Alt' }
    expect(keyToAction(ev('5', init))).toBeNull()
  })

  it.each(['q', 'e', 'ArrowLeft', 'ArrowDown'])('does not handle %s', (k) => {
    expect(keyToAction(ev(k))).toBeNull()
  })
})

describe('power keys', () => {
  it('10ˣ uses the power action', () => {
    expect(KEYS.log?.shift?.cmd).toEqual({ type: 'power', base: '10' })
  })

  it('eˣ uses the power action', () => {
    expect(KEYS.ln?.shift?.cmd).toEqual({ type: 'power', base: 'e' })
  })
})
