import { resolve } from 'node:path'
import { defineConfig, devices } from '@playwright/test'
import { config } from 'dotenv'
import { assertLocalEnv } from './scripts/local-env'

config({ path: resolve(__dirname, '.env.local') })
assertLocalEnv(__dirname)

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  failOnFlakyTests: !!process.env.CI,
  workers: 1,
  reporter: process.env.CI
    ? process.env.PLAYWRIGHT_BLOB
      ? [['github'], ['blob']]
      : [['github'], ['html']]
    : [['html']],
  timeout: 30_000,
  expect: { timeout: 5_000 },
  outputDir: 'test-results',
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
  },
  projects: [
    { name: 'setup', testMatch: 'auth.setup.ts' },
    { name: 'admin-setup', testMatch: 'admin-auth.setup.ts' },
    {
      name: 'internal-exam-student-setup',
      testMatch: 'internal-exam-student-auth.setup.ts',
      // Runs after admin-setup, because it signs in as the admin. It must NOT create the admin
      // itself: ensureAdminTestUser() can reset the password, which revokes the session that
      // admin-setup saved to e2e/.auth/admin.json.
      dependencies: ['admin-setup'],
    },
    {
      name: 'e2e',
      testMatch: '**/*.spec.ts',
      testIgnore: [
        '**/redteam/**',
        '**/admin-*.spec.ts',
        // Internal Exam cross-role specs need both admin + student auth
        // states; they run under the admin-e2e project (depends on
        // admin-setup) and open a separate student context inside the test.
        '**/internal-exam-*.spec.ts',
      ],
      dependencies: ['setup'],
    },
    {
      name: 'admin-e2e',
      testMatch: ['**/admin-*.spec.ts', '**/internal-exam-*.spec.ts'],
      testIgnore: '**/redteam/**',
      // The internal-exam specs use a student of their own, not user.json: settings.spec.ts in the
      // `e2e` project changes the password of the shared student, which revokes that session.
      // `setup` creates the shared student, who signs in for the access tests of
      // admin-students.spec.ts. Do not call ensureTestUser() there: it can reset the password,
      // which revokes the session that `setup` saved to e2e/.auth/user.json.
      dependencies: ['setup', 'admin-setup', 'internal-exam-student-setup'],
    },
    {
      name: 'redteam',
      testDir: './e2e/redteam',
      testMatch: '**/*.spec.ts',
    },
  ],
  webServer: {
    command: process.env.CI ? 'pnpm start' : 'pnpm dev',
    port: 3000,
    timeout: 60_000,
  },
})
