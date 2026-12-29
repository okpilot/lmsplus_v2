import { resolve } from 'node:path'
import type { Database } from '@repo/db/types'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { config } from 'dotenv'
import { isLocalSupabaseUrl, urlHostForLog } from './content-assertions'

/** Service-role client for test-data scripts. It reaches only the local database (R-REC-05). */
export function createLocalClient(): SupabaseClient<Database> {
  config({ path: resolve(__dirname, '../.env.local') })
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321'
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY')
  if (!isLocalSupabaseUrl(url)) {
    throw new Error(`Refusing non-local Supabase URL: ${urlHostForLog(url)}`)
  }
  return createClient<Database>(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}
