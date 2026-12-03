import { describe, expect, it } from 'vitest'
import {
  canAddNote,
  canLogIncident,
  canManageSitting,
  canModifyRecord,
  editedCaption,
  isStale,
  notesSuffix,
} from './notes'

describe('canAddNote (A1)', () => {
  it.each(['open', 'closed'] as const)('is true with a session on a %s sitting', (s) => {
    expect(canAddNote({ sessionId: 's-1' }, s)).toBe(true)
  })

  it.each(['scheduled', 'cancelled'] as const)('is false on a %s sitting', (s) => {
    expect(canAddNote({ sessionId: 's-1' }, s)).toBe(false)
  })

  it.each(['open', 'closed'] as const)('is false without a session on a %s sitting', (s) => {
    expect(canAddNote({ sessionId: null }, s)).toBe(false)
  })
})

describe('notesSuffix (A2)', () => {
  it('is empty for 0', () => {
    expect(notesSuffix(0)).toBe('')
  })
  it('is " · Notes (3)" for 3', () => {
    expect(notesSuffix(3)).toBe(' · Notes (3)')
  })
})

describe('isStale (A3)', () => {
  it('is false when equal and true otherwise', () => {
    expect(isStale(2, 2)).toBe(false)
    expect(isStale(2, 3)).toBe(true)
    expect(isStale(3, 2)).toBe(true)
  })
})

describe('canModifyRecord (A19)', () => {
  const instructor = { userId: 'u-1', role: 'instructor' as const }
  const admin = { userId: 'u-9', role: 'admin' as const }

  it.each(['open', 'closed'] as const)('allows the author on a %s sitting', (s) => {
    expect(canModifyRecord(instructor, 'u-1', s)).toBe(true)
  })

  it.each(['open', 'closed'] as const)('allows an admin who is not the author on %s', (s) => {
    expect(canModifyRecord(admin, 'u-1', s)).toBe(true)
  })

  it('denies a non-author instructor', () => {
    expect(canModifyRecord(instructor, 'u-2', 'open')).toBe(false)
  })

  it.each(['scheduled', 'cancelled'] as const)('denies everyone on a %s sitting', (s) => {
    expect(canModifyRecord(admin, 'u-9', s)).toBe(false)
    expect(canModifyRecord(instructor, 'u-1', s)).toBe(false)
  })

  it('denies a null viewer', () => {
    expect(canModifyRecord(null, 'u-1', 'open')).toBe(false)
  })
})

describe('editedCaption (A19)', () => {
  it('is empty when never edited', () => {
    expect(editedCaption(null, null)).toBe('')
  })
  it('names the UTC time and the editor', () => {
    expect(editedCaption('2026-11-20T09:41:07Z', 'Ann Editor')).toBe(
      'Edited 09:41:07 UTC by Ann Editor',
    )
  })
})

describe('canLogIncident (B1)', () => {
  it.each(['open', 'closed'] as const)('is true on a %s sitting', (s) => {
    expect(canLogIncident(s)).toBe(true)
  })

  it.each(['scheduled', 'cancelled'] as const)('is false on a %s sitting', (s) => {
    expect(canLogIncident(s)).toBe(false)
  })
})

describe('canManageSitting (X1)', () => {
  it('is true for an admin viewer', () => {
    expect(canManageSitting({ role: 'admin' })).toBe(true)
  })
  it('is false for an instructor viewer', () => {
    expect(canManageSitting({ role: 'instructor' })).toBe(false)
  })
  it('is false for a null viewer', () => {
    expect(canManageSitting(null)).toBe(false)
  })
  it('is false for an undefined viewer', () => {
    expect(canManageSitting(undefined)).toBe(false)
  })
})
