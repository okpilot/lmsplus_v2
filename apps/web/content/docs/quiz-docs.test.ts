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

  it.each(['internal-exam.md', 'vfr-rt.md'])(
    'says the flight computer is for computer and tablet only in %s',
    (file) => {
      const text = readFileSync(join(__dirname, file), 'utf8')
      expect(text).toContain('A flight computer is also available (computer and tablet only).')
    },
  )

  it('says the protractor moves by its centre or frosted edge', () => {
    const text = readFileSync(join(__dirname, 'quiz.md'), 'utf8')
    expect(text).toContain(
      'Drag the centre or the frosted edge of the protractor to move it and the red N to turn it.',
    )
    expect(text).not.toContain('Drag the frosted edge of the protractor')
    expect(text).not.toContain('Drag the protractor to move it')
  })
})
