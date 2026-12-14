import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FC_LAYERS } from './fc-layers'
import { SIDE_DISCS } from './hit-test'

const dir = join(__dirname, '../../../public/quiz-tools/fc')

describe('FC_LAYERS', () => {
  it.each(['calculator', 'wind'] as const)('lists every %s-side disc', (side) => {
    const listed = JSON.stringify(FC_LAYERS[side])
    for (const key of SIDE_DISCS[side]) expect(listed).toContain(key)
  })

  it('has a 625 px and a 1250 px WebP in public for every disc', () => {
    const keys = [...SIDE_DISCS.calculator, ...SIDE_DISCS.wind]
    const missing = keys.flatMap((k) =>
      [625, 1250].map((w) => `${k}-${w}.webp`).filter((f) => !existsSync(join(dir, f))),
    )
    expect(keys).toHaveLength(8)
    expect(missing).toEqual([])
  })
})
