// Run: node --test .claude/hooks/catalogue.repo.test.mjs
//
// The catalogue against the repo at HEAD and against fixture repos wired to lefthook, workflows and
// settings.json.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { CLI, GUARD, WORKFLOW, withRepo } from './catalogue.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const CATALOGUE = join(ROOT, '.claude/catalogue/catalogue.json')
const pipeline = JSON.parse(readFileSync(join(ROOT, '.claude/pipeline.json'), 'utf8'))
const guardKeys = Object.entries(pipeline.guards)
  .filter(([k, v]) => k !== '_' && !v.exempt)
  .map(([k]) => k)

function buildRepo() {
  const r = runNode('catalogue build', [CLI, 'build'], { cwd: ROOT })
  assert.equal(r.status, 0, `${r.stderr}\n${r.stdout}`)
  return JSON.parse(readFileSync(CATALOGUE, 'utf8'))
}

// AC1
// MUTATION: the build blocks on every input
// GROUP: catalogue-always-blocks
test('builds one check item per non-exempt guard with every required field', () => {
  const cat = buildRepo()
  assert.ok(guardKeys.length > 0)
  for (const key of guardKeys) {
    const item = cat.checks.find((c) => c.file === key)
    assert.ok(item, `no check item for ${key}`)
    assert.match(item.id, /^CHK-[A-Z]+-\d{2}$/)
    assert.equal(item.kind, 'guard')
    assert.equal(typeof item.description, 'string')
    assert.ok(item.description.length > 0)
    for (const f of ['runs', 'tests', 'tags']) assert.ok(Array.isArray(item[f]), `${key}.${f}`)
    assert.deepEqual(item.tests, pipeline.guards[key].suites)
  }
})

// AC2
// MUTATION: the build blocks on every input
// GROUP: catalogue-always-blocks
test('lists at least one place it runs for every non-exempt guard', () => {
  const cat = buildRepo()
  for (const key of guardKeys) {
    const item = cat.checks.find((c) => c.file === key)
    assert.ok(item, `no check item for ${key}`)
    assert.ok(item.runs.length > 0, `${key} has no runs entry`)
  }
})

// AC8
// MUTATION: the build blocks on every input, or the catalogue file is not written
// GROUP: catalogue-always-blocks, build-not-written
test('lists the lefthook hook, workflow step and settings event that run a guard', () =>
  withRepo(
    (r) => {
      assert.equal(r.run(['build']).status, 0)
      const item = r.catalogue().checks.find((c) => c.id === 'CHK-DB-01')
      const runs = JSON.stringify(item.runs)
      assert.match(runs, /pre-commit/)
      assert.match(runs, /guard-cmd/)
      assert.match(runs, /w\.yml/)
      assert.match(runs, /Run guard step/)
      assert.match(runs, /PreToolUse/)
    },
    {
      files: {
        'lefthook.yml': `pre-commit:\n  commands:\n    guard-cmd:\n      run: node ${GUARD}\n`,
        '.github/workflows/w.yml': WORKFLOW,
        '.claude/settings.json': JSON.stringify({
          hooks: {
            PreToolUse: [
              {
                matcher: 'Bash',
                hooks: [{ type: 'command', command: `node "$CLAUDE_PROJECT_DIR"/${GUARD}` }],
              },
            ],
          },
        }),
      },
    },
  ))

// AC9
// MUTATION: the build blocks on every input
// GROUP: catalogue-always-blocks
test('build output is byte-identical after another biome format --write', () => {
  buildRepo()
  const before = readFileSync(CATALOGUE)
  execFileSync(join(ROOT, 'node_modules/.bin/biome'), ['format', '--write', CATALOGUE], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  assert.ok(before.length > 0)
  assert.equal(Buffer.compare(before, readFileSync(CATALOGUE)), 0)
})

const STEP =
  'node .claude/hooks/catalogue.mjs build && git ls-files --error-unmatch .claude/catalogue/catalogue.json && git diff --exit-code -- .claude/catalogue/catalogue.json'
const ciFreshCommand = () => {
  const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8')
  const m = ci.match(/- name: Catalogue is fresh\n\s+run: (.+)\n/)
  assert.ok(m, 'Catalogue is fresh step')
  return m[1]
}

// AC10
test('the CI freshness step is wired in the lint job of ci.yml', () => {
  const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8')
  assert.ok(ci.includes(`run: ${STEP}`))
})

// AC10
// MUTATION: the build blocks on every input, or the catalogue file is not written
// GROUP: catalogue-always-blocks, build-not-written
test('the freshness command fails when the committed catalogue differs from a fresh build', () =>
  withRepo((r) => {
    assert.equal(r.run(['build']).status, 0)
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'fixture')
    const fresh = runFresh(r)
    assert.equal(fresh.status, 0, fresh.out)
    r.write(GUARD, `console.log('guard')\n// Check-id: CHK-DB-01 — Changed description\n`)
    const stale = runFresh(r)
    assert.equal(stale.status, 1)
    assert.match(stale.out, /Changed description/)
  }))

// AC3
// MUTATION: the build blocks on every input, or the catalogue file is not written
// GROUP: catalogue-always-blocks, build-not-written
test('the freshness command fails when the catalogue file is not tracked', () =>
  withRepo((r) => {
    assert.equal(r.run(['build']).status, 0)
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'fixture')
    assert.equal(runFresh(r).status, 0)
    r.git('update-index', '--force-remove', '.claude/catalogue/catalogue.json')
    const res = runFresh(r)
    assert.notEqual(res.status, 0, res.out)
  }))

function runFresh(r) {
  const cmd = ciFreshCommand().replace('node .claude/hooks/catalogue.mjs', `node "${CLI}"`)
  try {
    const out = execFileSync('sh', ['-c', cmd], { cwd: r.dir, encoding: 'utf8', stdio: 'pipe' })
    return { status: 0, out }
  } catch (e) {
    return { status: e.status, out: `${e.stdout}\n${e.stderr}` }
  }
}

const MIG_IDS = ['R-MIG-01', 'R-MIG-02', 'R-MIG-03', 'R-MIG-04', 'R-MIG-05', 'R-MIG-06']
const DB_SKILL = '.claude/skills/supabase-rls/SKILL.md'
const E2E = '.github/workflows/e2e.yml'

test('catalogue lists R-MIG-01 to R-MIG-06 from the database skill with the database tag', () => {
  const cat = buildRepo()
  for (const id of MIG_IDS) {
    const rule = cat.rules.find((r) => r.id === id)
    assert.ok(rule, `no rule item for ${id}`)
    assert.equal(rule.file, DB_SKILL)
    assert.ok(rule.tags.includes('database'), `${id} tags: ${rule.tags}`)
    assert.ok(['existing', 'new'].includes(rule.checkStatus), `${id} status ${rule.checkStatus}`)
  }
})

test('R-MIG-05 links the database lint step and R-MIG-06 links the types step; the clean-reset job links no rule and the integration-tests job links no R-MIG rule', () => {
  const cat = buildRepo()
  const byFile = (f) => cat.checks.find((c) => c.file === f)
  const cleanReset = byFile(`${E2E}#job:migration-test`)
  const integration = byFile(`${E2E}#job:integration-tests`)
  const typesStep = byFile(
    `${E2E}#job:integration-tests/step:Verify generated DB types are committed`,
  )
  const lintStep = byFile(`${E2E}#job:migration-test/step:Database lint`)
  assert.ok(cleanReset, 'no check item for the migration-test job')
  assert.ok(integration, 'no check item for the integration-tests job')
  assert.ok(typesStep, 'no check item for the db types step')
  assert.ok(lintStep, 'no check item for the database lint step')
  const rule = (id) => cat.rules.find((r) => r.id === id)
  assert.ok(rule('R-MIG-05'), 'no rule item for R-MIG-05')
  assert.ok(rule('R-MIG-06'), 'no rule item for R-MIG-06')
  assert.equal(rule('R-MIG-05').checkStatus, 'existing')
  assert.equal(lintStep.id, 'CHK-DB-09')
  assert.deepEqual([...rule('R-MIG-05').checks].sort(), [lintStep.id])
  assert.deepEqual([...lintStep.enforces].sort(), ['R-MIG-05'])
  assert.deepEqual([...rule('R-MIG-06').checks].sort(), [typesStep.id])
  assert.deepEqual([...typesStep.enforces].sort(), ['R-MIG-06'])
  assert.deepEqual(cleanReset.enforces, [])
  assert.deepEqual(
    integration.enforces.filter((id) => id.startsWith('R-MIG-')),
    [],
  )
})

// AC10
// MUTATION: the words search does not read the Rule: text
// GROUP: catalogue-always-blocks, q-rule-text-not-searched
test('q procedural finds R-MIG-05 in the repo catalogue', () => {
  buildRepo()
  const res = runNode('catalogue q', [CLI, 'q', 'procedural'], { cwd: ROOT })
  assert.equal(res.status, 0, res.stderr)
  assert.match(res.stdout, /R-MIG-05/)
})

// AC11
// MUTATION: the build blocks on every input, or the category step of q is dropped
// GROUP: catalogue-always-blocks, q-category-step-dropped
test('q R-MIG prints R-MIG-01 to R-MIG-06 and no other rule', () => {
  buildRepo()
  const res = runNode('catalogue q', [CLI, 'q', 'R-MIG'], { cwd: ROOT })
  assert.equal(res.status, 0, res.stderr)
  const ids = new Set(res.stdout.match(/\bR-[A-Z]+-\d{2}\b/g))
  assert.deepEqual([...ids].sort(), MIG_IDS)
})

const TEST_IDS = Array.from({ length: 10 }, (_, i) => `R-TEST-${String(i + 1).padStart(2, '0')}`)
const TESTING_SKILL = '.claude/skills/code-style/testing.md'

// MUTATION: the build blocks on every input
// GROUP: catalogue-always-blocks
test('catalogue lists R-TEST-01 to R-TEST-10 once each from the testing skill, with CHK-TEST-01 enforcing R-TEST-05 and CHK-TEST-02 enforcing R-TEST-01', () => {
  const cat = buildRepo()
  for (const id of TEST_IDS) {
    const rules = cat.rules.filter((r) => r.id === id)
    assert.equal(rules.length, 1, `${id} appears ${rules.length} times`)
    assert.equal(rules[0].file, TESTING_SKILL)
  }
  const chk = (id) => cat.checks.find((c) => c.id === id)
  assert.ok(chk('CHK-TEST-01'), 'no CHK-TEST-01')
  assert.ok(chk('CHK-TEST-02'), 'no CHK-TEST-02')
  assert.ok(
    chk('CHK-TEST-01').enforces.includes('R-TEST-05'),
    'CHK-TEST-01 does not enforce R-TEST-05',
  )
  assert.ok(
    chk('CHK-TEST-02').enforces.includes('R-TEST-01'),
    'CHK-TEST-02 does not enforce R-TEST-01',
  )
})

const FN_IDS = Array.from({ length: 10 }, (_, i) => `R-FN-${String(i + 1).padStart(2, '0')}`)

// MUTATION: the build blocks on every input
// GROUP: catalogue-always-blocks
test('catalogue lists R-FN-01 to R-FN-10 once each from the database skill with the database tag, with CHK-DB-10 enforcing R-FN-03 and CHK-DB-11 enforcing R-FN-10', () => {
  const cat = buildRepo()
  for (const id of FN_IDS) {
    const rules = cat.rules.filter((r) => r.id === id)
    assert.equal(rules.length, 1, `${id} appears ${rules.length} times`)
    assert.equal(rules[0].file, DB_SKILL)
    assert.ok(rules[0].tags.includes('database'), `${id} tags: ${rules[0].tags}`)
  }
  const chk = (id) => cat.checks.find((c) => c.id === id)
  assert.ok(chk('CHK-DB-10'), 'no CHK-DB-10')
  assert.ok(chk('CHK-DB-11'), 'no CHK-DB-11')
  assert.ok(chk('CHK-DB-10').enforces.includes('R-FN-03'), 'CHK-DB-10 does not enforce R-FN-03')
  assert.ok(chk('CHK-DB-11').enforces.includes('R-FN-10'), 'CHK-DB-11 does not enforce R-FN-10')
})

const ruleIds = (area, n) =>
  Array.from({ length: n }, (_, i) => `R-${area}-${String(i + 1).padStart(2, '0')}`)
const AREAS = [
  {
    ids: ruleIds('ACCESS', 10),
    file: '.claude/skills/supabase-rls/access-rules.md',
    tags: ['security'],
  },
  {
    ids: ruleIds('ORG', 7),
    file: '.claude/skills/security/organisation-rules.md',
    tags: ['security', 'personal-data'],
  },
  { ids: ruleIds('MODEL', 3), file: '.claude/skills/supabase-rls/SKILL.md', tags: ['database'] },
]

// MUTATION: the build blocks on every input
// GROUP: catalogue-always-blocks
test('the build lists R-ACCESS-01 to 10, R-ORG-01 to 07 and R-MODEL-01 to 03 with their home file', () => {
  const cat = buildRepo()
  for (const area of AREAS) {
    for (const id of area.ids) {
      const rules = cat.rules.filter((r) => r.id === id)
      assert.equal(rules.length, 1, `${id} appears ${rules.length} times`)
      assert.equal(rules[0].file, area.file, `${id} file`)
      for (const tag of area.tags) {
        assert.ok(rules[0].tags.includes(tag), `${id} tags: ${rules[0].tags}`)
      }
    }
  }
})

const SECURITY_DIR = '.claude/skills/security'
const ENTRY_AREAS = [
  { ids: ruleIds('AUTH', 10), file: `${SECURITY_DIR}/sign-in-rules.md` },
  { ids: ruleIds('INPUT', 8), file: `${SECURITY_DIR}/input-rules.md` },
  { ids: ruleIds('ENTRY', 6), file: `${SECURITY_DIR}/entry-rules.md` },
  { ids: ruleIds('LOG', 3), file: `${SECURITY_DIR}/SKILL.md` },
  { ids: ruleIds('HDR', 1), file: `${SECURITY_DIR}/SKILL.md` },
  { ids: ruleIds('SECRET', 4), file: `${SECURITY_DIR}/SKILL.md` },
]

// MUTATION: the build blocks on every input
// GROUP: catalogue-always-blocks
test('the build lists R-AUTH-01 to 10, R-INPUT-01 to 08, R-ENTRY-01 to 06, R-LOG-01 to 03, R-HDR-01 and R-SECRET-01 to 04 with their home file and tag', () => {
  const cat = buildRepo()
  for (const area of ENTRY_AREAS) {
    for (const id of area.ids) {
      const rules = cat.rules.filter((r) => r.id === id)
      assert.equal(rules.length, 1, `${id} appears ${rules.length} times`)
      assert.equal(rules[0].file, area.file, `${id} file`)
      assert.ok(rules[0].tags.includes('security'), `${id} tags: ${rules[0].tags}`)
    }
  }
})

// MUTATION: the build blocks on every input
// GROUP: catalogue-always-blocks
test('the build lists R-ASSESS-01 to 15 with their home file and tag', () => {
  const cat = buildRepo()
  for (const id of ruleIds('ASSESS', 15)) {
    const rules = cat.rules.filter((r) => r.id === id)
    assert.equal(rules.length, 1, `${id} appears ${rules.length} times`)
    assert.equal(rules[0].file, `${SECURITY_DIR}/exam-rules.md`, `${id} file`)
    for (const tag of ['exam', 'security']) {
      assert.ok(rules[0].tags.includes(tag), `${id} tags: ${rules[0].tags}`)
    }
  }
})

// MUTATION: the build blocks on every input
// GROUP: catalogue-always-blocks
test('the build lists R-REC-01 to 07 and R-PRIV-01 to 08 with their home file and tag', () => {
  const cat = buildRepo()
  const areas = [
    { ids: ruleIds('REC', 7), file: '.claude/skills/supabase-rls/record-rules.md' },
    { ids: ruleIds('PRIV', 8), file: `${SECURITY_DIR}/privacy-rules.md` },
  ]
  for (const area of areas) {
    for (const id of area.ids) {
      const rules = cat.rules.filter((r) => r.id === id)
      assert.equal(rules.length, 1, `${id} appears ${rules.length} times`)
      assert.equal(rules[0].file, area.file, `${id} file`)
      for (const tag of ['personal-data', 'security']) {
        assert.ok(rules[0].tags.includes(tag), `${id} tags: ${rules[0].tags}`)
      }
    }
  }
})

const UI_AREAS = [
  { ids: ruleIds('UF', 12), file: '.claude/skills/user-feedback/SKILL.md' },
  { ids: ruleIds('UI', 15), file: '.claude/skills/ui-ux/SKILL.md' },
]

// MUTATION: the build blocks on every input
// GROUP: catalogue-always-blocks
test('the build lists R-UF-01 to 12 and R-UI-01 to 15 with their home file and tag', () => {
  const cat = buildRepo()
  for (const area of UI_AREAS) {
    for (const id of area.ids) {
      const rules = cat.rules.filter((r) => r.id === id)
      assert.equal(rules.length, 1, `${id} appears ${rules.length} times`)
      assert.equal(rules[0].file, area.file, `${id} file`)
      assert.ok(rules[0].tags.includes('ui'), `${id} tags: ${rules[0].tags}`)
    }
  }
})

const REV_AREAS = [
  { ids: ruleIds('REV', 3), file: '.claude/skills/review-gate/review-rules.md', tag: 'gate' },
  {
    ids: ruleIds('REV', 10).slice(3),
    file: '.claude/skills/security/review-rules.md',
    tag: 'gate',
  },
  { ids: ruleIds('OPS', 7), file: '.claude/skills/ops/SKILL.md', tag: 'gate' },
  {
    ids: ruleIds('CMT', 3),
    file: '.claude/skills/code-style/docs-and-comments.md',
    tag: 'docs',
  },
]

// MUTATION: the build blocks on every input
// GROUP: catalogue-always-blocks
test('the build lists R-REV-01 to 10, R-OPS-01 to 07 and R-CMT-01 to 03 with their home file and tag, and CHK-SEC-04 and CHK-SEC-05 enforce the rules that name them', () => {
  const cat = buildRepo()
  for (const area of REV_AREAS) {
    for (const id of area.ids) {
      const rules = cat.rules.filter((r) => r.id === id)
      assert.equal(rules.length, 1, `${id} appears ${rules.length} times`)
      assert.equal(rules[0].file, area.file, `${id} file`)
      assert.ok(rules[0].tags.includes(area.tag), `${id} tags: ${rules[0].tags}`)
    }
  }
  const chk = (id) => cat.checks.find((c) => c.id === id)
  assert.ok(chk('CHK-SEC-04'), 'no CHK-SEC-04')
  assert.ok(chk('CHK-SEC-05'), 'no CHK-SEC-05')
  assert.ok(chk('CHK-SEC-04').enforces.includes('R-REV-01'), 'CHK-SEC-04 does not enforce R-REV-01')
  assert.ok(chk('CHK-SEC-05').enforces.includes('R-REV-02'), 'CHK-SEC-05 does not enforce R-REV-02')
})

/** Each rule id that `text` names, once. */
const ruleIdsIn = (text) => [...new Set(text.match(/\bR-[A-Z]+-\d+/g) ?? [])]

/** The rule ids that `text` names and the catalogue does not list. */
const unknownRuleIds = (text, cat) =>
  ruleIdsIn(text).filter((id) => !cat.rules.some((rule) => rule.id === id))

// MUTATION: the build blocks on every input
// GROUP: catalogue-always-blocks
test('each rule id that a reviewer file names is in the catalogue', () => {
  const cat = buildRepo()
  for (const folder of ['.claude/agents', '.github/review']) {
    const files = execFileSync('git', ['ls-files', '-z', '--', folder], { cwd: ROOT })
      .toString()
      .split('\0')
      .filter(Boolean)
    const texts = files.map((file) => [file, readFileSync(join(ROOT, file), 'utf8')])
    assert.ok(
      texts.some(([, text]) => ruleIdsIn(text).length > 0),
      `no rule id in ${folder}`,
    )
    for (const [file, text] of texts) assert.deepEqual(unknownRuleIds(text, cat), [], file)
  }
})

// MUTATION: the build blocks on every input
// GROUP: catalogue-always-blocks
test('a rule id that no rule file defines is reported', () => {
  const text = 'Read R-TEST-01, R-TEST-99, R-NONE-01, R-TEST-1 and again R-TEST-99.'
  assert.deepEqual(unknownRuleIds(text, buildRepo()), ['R-TEST-99', 'R-NONE-01', 'R-TEST-1'])
})

// Real repo.
// MUTATION: the rules with a common word are lost, or a name with `_` counts as a common word
// GROUP: q-word-hits-dropped, q-underscore-not-sure, q-rule-text-not-searched,
// q-rules-searched-with-id
test('q on the committed items keeps each rule, in the line for its kind of hit', () => {
  const rulesOf = (term) => {
    const res = runNode('catalogue q', [CLI, 'q', term], { cwd: ROOT })
    assert.equal(res.status, 0, res.stderr)
    return res.stdout.split('\n').filter((l) => l.startsWith('rules '))
  }
  const [, users] = rulesOf('public.users')
  assert.match(users, /^rules with the word "users", can mean something else: .*\bR-ACCESS-07\b/)
  const [, courses] = rulesOf('public.courses')
  assert.match(courses, /^rules with the word "courses", .*\bR-ACCESS-08\b/)
  assert.match(rulesOf('is_admin')[0], /^rules and checks: .*\bR-ACCESS-03\b/)
})
