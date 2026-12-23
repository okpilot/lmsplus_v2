import path from 'node:path'
import { defineConfig } from 'vitest/config'

// App-layer DB integration tier (#925): runs real apps/web query code + Server
// Actions against a real local Postgres (no Supabase mocking). Node environment,
// separate file glob from the unit suite so the two never overlap.
export default defineConfig({
  test: {
    expect: { requireAssertions: true },
    environment: 'node',
    globals: true,
    globalSetup: [
      path.resolve(__dirname, '../../packages/db/src/__integration__/require-local-database.ts'),
    ],
    // Restore every vi.spyOn spy to its original before each test, mirroring the
    // unit config — closes the assertion-throw spy-leak class here too (#929).
    // Does not touch the vi.mock() module mocks below (those mock factories are
    // unaffected by restoreMocks, which only restores spies).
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
