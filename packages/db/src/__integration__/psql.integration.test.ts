import { expect, it } from 'vitest'
import { psql } from './psql'

it('gives an output of more than 1 MiB complete', () => {
  const { out, err } = psql(`SELECT repeat('x', 2000000);`)

  expect(err).toBe('')
  expect(out).toHaveLength(2_000_000)
})
