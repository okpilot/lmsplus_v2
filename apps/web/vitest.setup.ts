import '@testing-library/jest-dom/vitest'

// Unit tests never reach a real Supabase: a shell that exported apps/web/.env.local would
// otherwise let unmocked clients call the local stack. Tests that need a value use vi.stubEnv.
delete process.env.NEXT_PUBLIC_SUPABASE_URL
delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
delete process.env.SUPABASE_SERVICE_ROLE_KEY
