import { defineConfig } from 'vitest/config'

// Tests that run DDL on a shared table use the `.serial.integration.test.ts` suffix and run alone, after the parallel group.
// `CREATE POLICY`, `ALTER POLICY`, `DROP POLICY` and `DROP TRIGGER` count too: for these, `supautils` locks tables
// of `auth`, `storage` and `realtime`.
const SERIAL_DDL = 'src/__integration__/**/*.serial.integration.test.ts'

export default defineConfig({
  test: {
    expect: { requireAssertions: true },
    // No pool override: each test file runs in its own worker (default `forks`
    // pool), so module-level state in shared helpers (e.g. the `suffix` in
    // src/__integration__/vfr-rt-helpers.ts) is initialised per-file. All those
    // workers share ONE Postgres, and literal code/slug/email prefixes ARE
    // reused across files, so isolation rests on `fixtureSuffix()` carrying real
    // entropy — not on the prefixes. `isolate: false` is the one setting that
    // would share that module state across files in a worker; before adding it,
    // confirm every helper still keys its seed rows uniquely.
    environment: 'node',
    globals: true,
    globalSetup: ['./src/__integration__/require-local-database.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    projects: [
      {
        extends: true,
        test: {
          name: 'parallel',
          include: ['src/__integration__/**/*.integration.test.ts'],
          exclude: ['node_modules', SERIAL_DDL],
          sequence: { groupOrder: 0 },
        },
      },
      {
        extends: true,
        test: {
          name: 'serial',
          include: [SERIAL_DDL],
          sequence: { groupOrder: 1 },
          maxWorkers: 1,
        },
      },
    ],
  },
})
