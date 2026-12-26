/**
 * Pure stat helpers for the dashboard data layer.
 * Extracted from dashboard.ts.
 */

import type { createServerSupabaseClient } from '@repo/db/server'
import { atGoal } from '@/lib/utils/mastery-tone'

type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

export async function getQuestionsToday(supabase: SupabaseClient, userId: string): Promise<number> {
  const todayStart = new Date(Date.now()).toISOString().slice(0, 10)
  const { count, error } = await supabase
    .from('counted_student_responses')
    .select('*', { count: 'exact', head: true })
    .eq('student_id', userId)
    .gte('created_at', todayStart)
  if (error) throw new Error(`Failed to fetch questions answered today: ${error.message}`)
  return count ?? 0
}

// bigint columns may serialize as strings depending on the PostgREST driver; coerce with Number().
type StreakRow = { current_streak: number | string; best_streak: number | string }

export async function getStreakData(
  supabase: SupabaseClient,
): Promise<{ currentStreak: number; bestStreak: number }> {
  // The database computes the streak: a client read of all answers stops at the 1000-row limit of
  // PostgREST, and the streak would be too short.
  const { data, error } = await supabase.rpc('get_student_streak')
  if (error) throw new Error(`Failed to fetch streak: ${error.message}`)
  // Wire shape is not validated by the client — guard the array per code-style §5.
  const rows: StreakRow[] = Array.isArray(data) ? data : []
  const row = rows[0] ?? { current_streak: 0, best_streak: 0 }
  return {
    currentStreak: Number(row.current_streak),
    bestStreak: Number(row.best_streak),
  }
}

type LastPracticedRow = { subject_id: string; last_practiced_at: string }

export async function fetchLastPracticed(supabase: SupabaseClient): Promise<Map<string, string>> {
  // The database computes the last date of each subject: a client read of all answers stops at the
  // 1000-row limit of PostgREST, and some subjects would have no date.
  const { data, error } = await supabase.rpc('get_student_last_practiced')
  if (error) throw new Error(`Failed to fetch last-practiced: ${error.message}`)

  // Wire shape is not validated by the client — guard the array per code-style §5.
  const latestPerSubject = new Map<string, string>()
  const rows: LastPracticedRow[] = Array.isArray(data) ? data : []
  for (const row of rows) {
    if (row.subject_id && row.last_practiced_at) {
      latestPerSubject.set(row.subject_id, row.last_practiced_at)
    }
  }
  return latestPerSubject
}

export function mergeLastPracticed<T extends { id: string; lastPracticedAt: string | null }>(
  subjects: T[],
  latestPerSubject: Map<string, string>,
): T[] {
  return subjects.map((s) => ({
    ...s,
    lastPracticedAt: latestPerSubject.get(s.id) ?? null,
  }))
}

export function computeExamReadiness(subjects: { masteryPercentage: number }[]): {
  readyCount: number
  totalCount: number
  projectedDate: string | null
} {
  const readyCount = subjects.filter((s) => atGoal(s.masteryPercentage)).length
  const totalCount = subjects.length
  return { readyCount, totalCount, projectedDate: null }
}
