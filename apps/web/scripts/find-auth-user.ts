import type { SupabaseClient } from '@supabase/supabase-js'

type AuthAdminLister = { auth: { admin: Pick<SupabaseClient['auth']['admin'], 'listUsers'> } }

const PER_PAGE = 1000
const MAX_PAGES = 100

/**
 * Walk auth users page by page (perPage 1000; the default is 50) and return
 * the id for `email`, or null once a short page ends the set. Throws on a list error and when
 * MAX_PAGES full pages pass without a match, so a caller's not-found path never fires past the cap.
 */
export async function findAuthUserIdByEmail(
  db: AuthAdminLister,
  email: string,
): Promise<string | null> {
  const wanted = email.toLowerCase()
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: PER_PAGE })
    if (error) throw new Error(`Listing users to locate ${email} (page ${page}): ${error.message}`)
    const batch = data?.users ?? []
    const existing = batch.find((u) => u.email?.toLowerCase() === wanted)
    if (existing) return existing.id
    if (batch.length < PER_PAGE) return null
  }
  throw new Error(
    `Lookup of ${email} stopped at the ${MAX_PAGES}-page cap (${MAX_PAGES * PER_PAGE} auth users) without a match`,
  )
}
