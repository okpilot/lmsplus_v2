import { describe, expect, it } from 'vitest'
import { DECLARATION_VERSION, declarationFor } from './declaration'

const IDENTITY = 'I am the person named on this account.'
const CAMERA =
  'My camera is on and stays on for the whole exam, showing my face and workspace, and I stay in the invigilation call.'
const NO_AIDS =
  'I will not use notes, books, other devices, websites, AI tools or help from anyone. Only materials the invigilator allows are permitted.'
const NO_COPY =
  'I will not copy, photograph, record or share any question, during or after the exam.'
const FAIL_LINE =
  'I understand the invigilator can end my attempt if I break these rules; an attempt ended this way counts as used and has no result.'

describe('DECLARATION_VERSION', () => {
  it('equals the 3.9 SQL literals exactly', () => {
    expect(DECLARATION_VERSION).toEqual({ remote: 'remote-v1', in_person: 'in-person-v1' })
  })
})

describe('declarationFor', () => {
  it('returns the remote version and the 5 remote items from concept.md', () => {
    expect(declarationFor('remote')).toEqual({
      version: 'remote-v1',
      items: [IDENTITY, CAMERA, NO_AIDS, NO_COPY, FAIL_LINE],
    })
  })

  it('returns the in-person version and the 4 in-person items without the camera clause', () => {
    const d = declarationFor('in_person')
    expect(d).toEqual({
      version: 'in-person-v1',
      items: [IDENTITY, NO_AIDS, NO_COPY, FAIL_LINE],
    })
    expect(d.items.join(' ')).not.toMatch(/camera/i)
  })
})
