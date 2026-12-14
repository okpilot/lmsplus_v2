import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('quiz docs', () => {
  it('names the zoom keys with a plain hyphen-minus', () => {
    const text = readFileSync(join(__dirname, 'quiz.md'), 'utf8')
    expect(text).toContain('The keys + - 0 also zoom and fit.')
  })

  it('says dragging moves the figure only when Draw is off', () => {
    const text = readFileSync(join(__dirname, 'quiz.md'), 'utf8')
    expect(text).toContain('Drag to move the figure when Draw is off.')
    expect(text).not.toContain('you can also move the figure by dragging')
  })
})
