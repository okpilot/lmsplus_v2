const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]']

/** Throws when `url` is not local. Same rule as `isLocalSupabaseUrl` in `apps/web/scripts/content-assertions.ts`. */
export function requireLocalDatabase(url: string | undefined): void {
  const host = url && URL.canParse(url) ? new URL(url).hostname : ''
  if (LOCAL_HOSTS.includes(host)) return
  throw new Error(
    `NEXT_PUBLIC_SUPABASE_URL must be a local address for integration tests; its host is "${host || 'missing or not readable'}"`,
  )
}

/** Vitest calls this before the first test (`globalSetup`). */
export function setup(): void {
  requireLocalDatabase(process.env.NEXT_PUBLIC_SUPABASE_URL)
}
