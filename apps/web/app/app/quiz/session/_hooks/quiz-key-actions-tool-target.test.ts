import { afterEach, describe, expect, it } from 'vitest'
import { isToolTarget } from './quiz-key-actions'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('isToolTarget', () => {
  it('is false for a null target', () => {
    expect(isToolTarget(null)).toBe(false)
  })

  it('is true for an element inside a tool window', () => {
    document.body.innerHTML = '<div data-quiz-tool><button id="k">5</button></div>'
    expect(isToolTarget(document.getElementById('k'))).toBe(true)
  })

  it('is false for an element outside any tool window', () => {
    document.body.innerHTML = '<div data-quiz-tool></div><button id="k">5</button>'
    expect(isToolTarget(document.getElementById('k'))).toBe(false)
  })
})
