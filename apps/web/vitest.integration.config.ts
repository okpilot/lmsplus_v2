import path from 'node:path'
import { defineConfig } from 'vitest/config'

// App-layer integration tests: real apps/web queries and Server Actions on a real local Postgres,
// without a Supabase mock. The unit suite excludes these files.
export default defineConfig({
  test: {
    expect: { requireAssertions: true },
    environment: 'node',
    globals: true,
    globalSetup: [
      path.resolve(__dirname, '../../packages/db/src/__integration__/require-local-database.ts'),
    ],
    // Restores every vi.spyOn spy before each test, as in the unit config. It does not touch the
    // vi.mock() modules of the setup file.
    restoreMocks: true,
    include: ['**/*.integration.test.ts'],
    exclude: ['node_modules', '.next'],
    // Mocks `next/headers`/`next/cache`/`next/navigation` once for the whole tier
    // so `createServerSupabaseClient()` reads a real session from an in-memory
    // cookie jar (see the setup file). Reset per-test there.
    setupFiles: ['./vitest.integration.setup.ts'],
    // Per-file process isolation is load-bearing: each test file authenticates its
    // own in-memory cookie jar on globalThis (see the setup file), so files must NOT
    // share a process. The forks pool gives each file its own process — do not switch
    // to a shared-thread pool or the jars would clobber each other across files.
    pool: 'forks',
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
      // Resolve @supabase/supabase-js via the packages/db install (same as the unit config).
      '@supabase/supabase-js': path.resolve(
        __dirname,
        '../../packages/db/node_modules/@supabase/supabase-js',
      ),
    },
  },
})
