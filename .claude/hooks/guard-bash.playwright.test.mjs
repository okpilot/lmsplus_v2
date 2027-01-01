// Unit test for the Playwright refusal in the PreToolUse Bash guard (#2209). Run:
//   node --test .claude/hooks/guard-bash.playwright.test.mjs
// Spawns the real hook with the hook payload on STDIN. A Playwright run is allowed only when every
// positional names one spec file, relative to apps/web: e2e/<name>.spec.ts or e2e/redteam/<name>.spec.ts.
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runNode } from './spawn.testkit.mjs'

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), 'guard-bash.js')

function run(command) {
  return runNode('guard-bash.js', [HOOK], {
    input: JSON.stringify({ tool_input: { command } }),
    timeout: 5_000,
  })
}

function blocks(title, command) {
  test(`refuses a Playwright run naming no spec: ${title}`, () => {
    const r = run(command)
    assert.equal(r.status, 2)
    assert.match(r.stderr, /names no spec file/)
  })
}

function allows(title, command) {
  test(`allows: ${title}`, () => {
    assert.equal(run(command).status, 0)
  })
}

const W = 'pnpm --filter @repo/web'

blocks('web e2e script', `${W} e2e`)
blocks('web e2e script with shard', `${W} e2e --shard=1/3`)
blocks('-F with e2e:redteam script', 'pnpm -F @repo/web e2e:redteam')
blocks('run subcommand with e2e script', `${W} run e2e`)
blocks('run before --filter with e2e script', 'pnpm run --filter @repo/web e2e')
blocks('e2e:ui script', `${W} e2e:ui`)
blocks('e2e:headed script', `${W} e2e:headed`)
blocks('root pnpm e2e', 'pnpm e2e')
blocks('turbo run e2e', 'turbo run e2e')
blocks('npm run e2e', 'npm run e2e')
blocks('pnpm turbo run e2e', 'pnpm turbo run e2e')
blocks('exec playwright test', `${W} exec playwright test`)
blocks('exec playwright test on the redteam project', `${W} exec playwright test --project=redteam`)
blocks('redteam directory positional', 'npx playwright test e2e/redteam')
blocks('bare word positional', 'npx playwright test admin')
blocks('grep only', 'npx playwright test --grep consent')
blocks('only-changed', 'npx playwright test --only-changed')
blocks('last-failed', 'npx playwright test --last-failed')
blocks('after cd', 'cd apps/web && npx playwright test')
blocks('inside bash -c', `bash -c "${W} e2e"`)
blocks('behind timeout', 'timeout 900 npx playwright test')
blocks('behind xargs', `printf 'x' | xargs ${W} exec playwright test`)
blocks('unexpanded variable', `${W} exec playwright test $SPECS`)
blocks('spec mixed with a directory word', `${W} e2e e2e/a.spec.ts admin`)
blocks('glob spec', `${W} exec playwright test e2e/*.spec.ts`)
blocks('question-mark glob spec', `${W} exec playwright test e2e/a?.spec.ts`)
blocks('bracket glob spec', `${W} exec playwright test e2e/[ab].spec.ts`)
blocks('spec path without the e2e prefix', `${W} exec playwright test a.spec.ts`)
blocks('spec path with the apps/web prefix', `${W} exec playwright test apps/web/e2e/a.spec.ts`)
blocks('--filter value taken for a spec', `pnpm --filter e2e/a.spec.ts exec playwright test`)
blocks('-F value then e2e script', `pnpm -F @repo/web e2e`)
blocks('browser option value taken as no spec', `${W} exec playwright test --browser chromium`)

allows('one spec with a project', `${W} exec playwright test e2e/consent.spec.ts --project=e2e`)
allows(
  'project value before one redteam spec',
  `${W} exec playwright test --project redteam e2e/redteam/x.spec.ts`,
)
allows('two specs, one with a line number', `${W} e2e e2e/a.spec.ts e2e/b.spec.ts:42`)
allows('redteam script with one spec', `${W} e2e:redteam e2e/redteam/x.spec.ts`)
allows('one spec after a double dash', `${W} e2e -- e2e/a.spec.ts`)
allows(
  'browser option value before a spec',
  `${W} exec playwright test --browser chromium e2e/a.spec.ts`,
)
allows('list', 'npx playwright test --list')
allows('help', 'npx playwright test --help')
allows('show-report', 'npx playwright show-report')
allows('browser install', 'npx playwright install chromium')
allows('vitest on the redteam directory', `${W} exec vitest run e2e/redteam`)
allows('seed script', `${W} exec tsx scripts/seed-e2e.ts`)
allows('gh workflow run', 'gh workflow run e2e.yml')
allows('git diff of the e2e directory', 'git diff -- apps/web/e2e')
allows('grep for the command text', 'grep -rn "playwright test" .claude')
allows('echo of the command text', 'echo pnpm e2e')
allows('commit message holding the command text', 'git commit -m "pnpm e2e"')

// Runner options and wrappers must not hide the Playwright command.
blocks('pnpm -w e2e', 'pnpm -w e2e')
blocks('pnpm --loglevel error then -F e2e script', 'pnpm --loglevel error -F @repo/web e2e')
blocks('turbo run with an output-logs option value', 'turbo run --output-logs errors-only e2e')
blocks('npx -p package then playwright test', 'npx -p @playwright/test playwright test')
blocks('yarn workspace e2e script', 'yarn workspace @repo/web e2e')
blocks('turbo run build and e2e tasks', 'turbo run build e2e')
blocks('pnpm turbo run lint and e2e tasks', 'pnpm turbo run lint e2e')
blocks('exec -c shell string', `${W} exec -c "playwright test"`)
blocks('exec sh -c shell string', `${W} exec sh -c "playwright test"`)
blocks('exec bash -c shell string with npx', `${W} exec bash -c "npx playwright test"`)
blocks('npx -c shell string', 'npx -c "playwright test"')
blocks('exec env prefix', `${W} exec env CI=1 playwright test`)
blocks('exec timeout prefix', `${W} exec timeout 900 playwright test`)
blocks('list after a double dash', 'npx playwright test -- --list')
blocks('list as the value of --grep', 'npx playwright test --grep --list')

allows(
  'optional-value option in the = form with one spec',
  `${W} exec playwright test --update-snapshots=all e2e/x.spec.ts`,
)
allows('turbo run build alone', 'turbo run build')
allows('pnpm -w lint', 'pnpm -w lint')
allows('npx -p package with one spec', 'npx -p @playwright/test playwright test e2e/x.spec.ts')
allows(
  'exec playwright with -c config after the command word',
  `${W} exec playwright test -c playwright.config.ts e2e/a.spec.ts`,
)
allows('exec vitest on e2e', `${W} exec vitest run e2e`)
allows('tsc project e2e', 'npx tsc -p e2e')
allows('show-report on e2e', 'npx playwright show-report e2e')
allows('biome check on e2e', 'pnpm exec biome check e2e')
allows('exec sh -c with one spec', `${W} exec sh -c "playwright test e2e/a.spec.ts"`)

test('refusal text names the = form for optional-value options', () => {
  const r = run(`${W} exec playwright test --update-snapshots e2e/x.spec.ts`)
  assert.equal(r.status, 2)
  assert.match(r.stderr, /--update-snapshots=all/)
})

// Optional-value options without `=` take the next word as their value: the spec is consumed.
blocks('--shuffle takes the spec as its value', `${W} exec playwright test --shuffle e2e/a.spec.ts`)
blocks(
  'e2e:redteam --shuffle takes the spec as its value',
  `${W} e2e:redteam --shuffle e2e/redteam/a.spec.ts`,
)
blocks('--debug takes the spec as its value', `${W} exec playwright test --debug e2e/a.spec.ts`)
blocks(
  '--only-changed takes the spec as its value',
  `${W} exec playwright test --only-changed e2e/a.spec.ts`,
)
// Required-value options missing from the value table.
blocks(
  '--add-reporter takes the spec as its value',
  `${W} exec playwright test --add-reporter e2e/a.spec.ts`,
)

allows('--ui-port value before one spec', `${W} exec playwright test --ui-port 9323 e2e/a.spec.ts`)
allows(
  '--add-reporter value before one spec',
  `${W} exec playwright test --add-reporter list e2e/a.spec.ts`,
)
allows(
  '--shuffle in the = form with one spec',
  `${W} exec playwright test --shuffle=1 e2e/a.spec.ts`,
)
allows(
  '--ui-host value before one spec',
  `${W} exec playwright test --ui-host 0.0.0.0 e2e/a.spec.ts`,
)
allows(
  '--run-agents value before one spec',
  `${W} exec playwright test --run-agents none e2e/a.spec.ts`,
)
allows(
  '--update-source-method value before one spec',
  `${W} exec playwright test --update-source-method patch e2e/a.spec.ts`,
)

allows(
  '--update-snapshots with a separate value before one spec',
  `${W} exec playwright test --update-snapshots all e2e/x.spec.ts`,
)

// Turbo detection: the word `turbo` as an argument must not hide an e2e script run.
blocks('turbo as a --grep value', `${W} e2e --grep turbo`)
blocks('turbo as a trailing argument of the root e2e script', 'pnpm e2e turbo')
blocks('turbo run with a package-qualified e2e task', 'turbo run @repo/web#e2e')
blocks(
  'pnpm turbo run with a package-qualified e2e:redteam task',
  'pnpm turbo run @repo/web#e2e:redteam',
)
blocks('npx turbo run lint and e2e tasks', 'npx turbo run lint e2e')
blocks('pnpm -w turbo run build and e2e tasks', 'pnpm -w turbo run build e2e')

allows(
  'e2e script with turbo as a --grep value and one spec',
  `${W} e2e --grep turbo e2e/a.spec.ts`,
)
allows('turbo run with a package-qualified build task', 'turbo run @repo/web#build')
allows('pnpm turbo run build', 'pnpm turbo run build')
allows('pnpm -w turbo run build', 'pnpm -w turbo run build')
allows('pnpm turbo run lint with a --filter value', 'pnpm turbo run lint --filter @repo/web')

// Version-pinned package specs (`name@version`) resolve to the same command.
blocks('npx playwright@latest test', 'npx playwright@latest test')
blocks(
  'pnpm dlx playwright@1.66.0 test with a project',
  'pnpm --filter @repo/web dlx playwright@1.66.0 test --project=redteam',
)
blocks('npx turbo@latest run e2e', 'npx turbo@latest run e2e')
blocks('pnpm dlx turbo@2 run e2e', 'pnpm dlx turbo@2 run e2e')
allows('npx playwright@latest test with one spec', 'npx playwright@latest test e2e/a.spec.ts')
allows('exec playwright show-report', `${W} exec playwright show-report`)
