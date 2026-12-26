'use server'

import { z } from 'zod'
import { requireAdmin } from '@/lib/auth/require-admin'

export type GetCorrectOptionResult = {
  correctOptionId: string | null
  /** null: no row was read (explanation_text is NOT NULL for every stored question). */
  explanationText: string | null
  explanationImageUrl: string | null
}

const NOT_LOADED: GetCorrectOptionResult = {
  correctOptionId: null,
  explanationText: null,
  explanationImageUrl: null,
}

/**
 * Reads the MC answer key and both explanation columns of one question for the edit dialog. It uses
 * an RPC, because the `authenticated` role has no SELECT right on these columns of `questions`: a
 * direct read fails with 42501.
 */
export async function getCorrectOption(p_question_id: unknown): Promise<GetCorrectOptionResult> {
  const parsed = z.uuid().safeParse(p_question_id)
  if (!parsed.success) {
    return NOT_LOADED
  }

  const { supabase } = await requireAdmin()

  const { data, error } = await supabase.rpc('get_question_authoring_fields', {
    p_question_id: parsed.data,
  })

  if (error) {
    console.error('[getCorrectOption] RPC error:', error.message)
    return NOT_LOADED
  }

  // RETURNS TABLE — data is an array with at most one row.
  const row = data?.[0]
  if (!row) return NOT_LOADED
  return {
    correctOptionId: row.correct_option_id ?? null,
    explanationText: row.explanation_text,
    explanationImageUrl: row.explanation_image_url ?? null,
  }
}
