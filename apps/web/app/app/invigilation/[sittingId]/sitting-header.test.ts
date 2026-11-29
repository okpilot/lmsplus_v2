import { describe, expect, it } from 'vitest'
import { permittedMaterialsText, sittingDescription } from './sitting-header'

describe('sittingDescription', () => {
  it('joins status, mode and invigilator', () => {
    expect(
      sittingDescription({
        status: 'open',
        mode: 'in_person',
        invigilatorName: 'Ann Instructor',
        permittedMaterials: null,
      }),
    ).toBe('Open · In person · Invigilator Ann Instructor')
  })
})

describe('permittedMaterialsText', () => {
  it('prefixes the materials', () => {
    expect(permittedMaterialsText({ permittedMaterials: 'E6B only' })).toBe(
      'Permitted materials: E6B only',
    )
  })

  it.each([null, ''])('returns null for %j', (v) => {
    expect(permittedMaterialsText({ permittedMaterials: v })).toBeNull()
  })
})
