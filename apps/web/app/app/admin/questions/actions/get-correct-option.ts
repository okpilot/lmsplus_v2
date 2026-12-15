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
 * Reads the REVOKE-gated MC answer key and both explanation columns for a single
 * question via the SECURITY DEFINER get_question_authoring_fields() RPC (#823,
 * #1397). A direct PostgREST SELECT on questions.correct_option_id raises 42501
 * for the `authenticated` role by design — this RPC is the only authenticated
 * read path. The admin edit dialog calls this when opening an existing question
 * so the "correct" radio and the explanation fields can be pre-seeded.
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
