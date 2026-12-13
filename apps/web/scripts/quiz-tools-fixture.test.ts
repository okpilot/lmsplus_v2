import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const PNG = join(__dirname, 'fixtures/quiz-tools/test-chart-ec-90-001.png')

describe('quiz-tools fixture chart', () => {
  it('is a 1200x848 PNG', () => {
    const buf = readFileSync(PNG)
    expect(buf.subarray(1, 4).toString('latin1')).toBe('PNG')
    expect(buf.readUInt32BE(16)).toBe(1200)
    expect(buf.readUInt32BE(20)).toBe(848)
  })
})
