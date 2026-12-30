import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const PNG = join(__dirname, 'fixtures/quiz-tools/test-chart-ec-90-001.png')
const SETUP_DIR = join(__dirname, 'fixtures/quiz-setup')
/** The size limit of the picture store (#2397). */
const STORE_LIMIT = 2_097_152

describe('quiz-tools fixture chart', () => {
  it('is a 1200x848 PNG that the picture store accepts', () => {
    const buf = readFileSync(PNG)
    expect(buf.subarray(1, 4).toString('latin1')).toBe('PNG')
    expect(buf.readUInt32BE(16)).toBe(1200)
    expect(buf.readUInt32BE(20)).toBe(848)
    expect(buf.length).toBeLessThanOrEqual(STORE_LIMIT)
  })
})

describe('quiz-setup fixture pictures', () => {
  it('are two PNG files that the picture store accepts', () => {
    const files = existsSync(SETUP_DIR) ? readdirSync(SETUP_DIR) : []
    const pictures = files.map((name) => {
      const buf = readFileSync(join(SETUP_DIR, name))
      return {
        format: buf.subarray(1, 4).toString('latin1'),
        fits: buf.length <= STORE_LIMIT,
      }
    })

    expect(pictures).toEqual([
      { format: 'PNG', fits: true },
      { format: 'PNG', fits: true },
    ])
  })
})
