import { revalidatePath } from 'next/cache'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/app/app/admin/internal-exams/sittings/actions/sitting-action-result', () => ({
  revalidateSitting: vi.fn(),
  sittingFailure: vi.fn((_m: string, fallback: string) => ({
    success: false as const,
    error: `shared:${fallback}`,
  })),
}))

import {
  revalidateSitting,
  sittingFailure,
} from '@/app/app/admin/internal-exams/sittings/actions/sitting-action-result'
import { noteFailure, revalidateNote } from './note-action-result'

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(sittingFailure).mockImplementation((_m, fallback) => ({
    success: false,
    error: `shared:${fallback}`,
  }))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('noteFailure', () => {
  it('returns the override copy for an exact RPC token', () => {
    expect(noteFailure('note_not_found', { note_not_found: 'Gone' }, 'fb')).toEqual({
      success: false,
      error: 'Gone',
    })
    expect(sittingFailure).not.toHaveBeenCalled()
  })

  it('delegates to the shared sitting mapping when no override matches', () => {
    expect(noteFailure('other', { note_not_found: 'Gone' }, 'fb')).toEqual({
      success: false,
      error: 'shared:fb',
    })
    expect(sittingFailure).toHaveBeenCalledWith('other', 'fb')
  })
})

describe('revalidateNote', () => {
  it('revalidates the sitting, the list and the sitting page', () => {
    revalidateNote('s-1')
    expect(revalidateSitting).toHaveBeenCalledWith('s-1')
    expect(revalidatePath).toHaveBeenCalledWith('/app/invigilation')
    expect(revalidatePath).toHaveBeenCalledWith('/app/invigilation/s-1')
  })
})
