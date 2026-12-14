import { afterEach, describe, expect, it } from 'vitest'
import { isInteractiveNonOption } from './quiz-key-actions'

afterEach(() => {
  document.body.innerHTML = ''
})

const el = (id: string) => document.getElementById(id)

describe('isInteractiveNonOption', () => {
  it('is false for a null target', () => {
    expect(isInteractiveNonOption(null)).toBe(false)
  })

  it.each([
    ['a button', '<button id="t">Next</button>'],
    ['a link with href', '<a id="t" href="/x">x</a>'],
    ['a role=button element', '<div id="t" role="button">x</div>'],
    ['a role=link element', '<span id="t" role="link">x</span>'],
    ['a summary', '<details><summary id="t">x</summary></details>'],
    ['a child of a button', '<button><span id="t">x</span></button>'],
  ])('is true for %s', (_name, html) => {
    document.body.innerHTML = html
    expect(isInteractiveNonOption(el('t'))).toBe(true)
  })

  it('is false for an answer option button', () => {
    document.body.innerHTML = '<button id="t" data-answer-option>A</button>'
    expect(isInteractiveNonOption(el('t'))).toBe(false)
  })

  it('is false for an element inside an answer option', () => {
    document.body.innerHTML = '<div data-answer-option><button id="t">A</button></div>'
    expect(isInteractiveNonOption(el('t'))).toBe(false)
  })

  it('is false for a plain element and a link without href', () => {
    document.body.innerHTML = '<div id="t">x</div><a id="u">y</a>'
    expect(isInteractiveNonOption(el('t'))).toBe(false)
    expect(isInteractiveNonOption(el('u'))).toBe(false)
  })
})
