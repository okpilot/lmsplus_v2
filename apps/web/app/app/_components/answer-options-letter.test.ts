import { describe, expect, it } from 'vitest'
import { optionLetter } from './answer-options'

const OPTIONS = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]

describe('optionLetter', () => {
  it('gives the letter shown beside the option', () => {
    expect(optionLetter(OPTIONS, 'a')).toBe('A')
    expect(optionLetter(OPTIONS, 'c')).toBe('C')
  })

  it('falls back to the position past the last letter, as the options do', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ id: `o${i}` }))
    expect(optionLetter(many, 'o8')).toBe('9')
  })

  it('is undefined for no id or an id that is not an option', () => {
    expect(optionLetter(OPTIONS, undefined)).toBeUndefined()
    expect(optionLetter(OPTIONS, 'zzz')).toBeUndefined()
  })
})
