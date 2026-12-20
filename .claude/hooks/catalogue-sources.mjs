// Derivation for the rules and checks catalogue (docs/decisions.md Decision 350). Imported by
// catalogue.mjs; not a guard and not a suite. Pure of CLI concerns: every problem is returned in
// `errors`, nothing exits.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { forEachRunStep } from './ci-run-steps.mjs'

const MAX_BUFFER = 64 * 1024 * 1024
const CHECK_ID_RE = /^\s*(?:\/\/|#)\s*Check-id:\s*(\S+)(?:\s+[—-]\s*(.*?))?\s*$/
const CHECK_RE = /^CHK-([A-Z]+)-\d{2}$/
const RULE_RE = /^R-([A-Z]+)-\d{2}$/
const RULE_HEAD_RE = /^###\s+(R-\S+)\s*(.*)$/
const STATUS = [
  ['existing check', 'existing'],
  ['new check', 'new'],
  ['not mechanisable', 'not mechanisable'],
]

function git(root, args) {
  return execFileSync('git', args, { cwd: root, maxBuffer: MAX_BUFFER, encoding: 'utf8' })
}

function trackedFiles(root, pathspec) {
  return git(root, ['ls-files', '-z', '--full-name', '--', ...pathspec])
    .split('\0')
    .filter((f) => f.length > 0)
}

function readTracked(root, file) {
  const full = join(root, file)
  return existsSync(full) ? readFileSync(full, 'utf8') : null
}

/** `{ id, description }` of a `Check-id:` comment line, or null. */
export function parseCheckId(line) {
  const m = CHECK_ID_RE.exec(line)
  return m ? { id: m[1], description: m[2] ?? '' } : null
}

/** The vocabulary file's parsed content; a missing or malformed file is an error. */
export function loadVocabulary(root, errors) {
  const path = '.claude/catalogue/vocabulary.json'
  const text = readTracked(root, path)
  if (text === null) {
    errors.push(`${path}: missing`)
    return { tags: [], ruleAreas: {}, checkAreas: {} }
  }
  const v = JSON.parse(text)
  const tags = new Set(v.tags ?? [])
  for (const group of ['ruleAreas', 'checkAreas']) {
    for (const [area, def] of Object.entries(v[group] ?? {})) {
      if (!/^[A-Z]+$/.test(area)) errors.push(`${path}: ${group} area "${area}" is not A-Z only`)
      for (const t of def.tags ?? []) {
        if (!tags.has(t)) errors.push(`${path}: ${group}.${area} lists tag "${t}" not in tags`)
      }
    }
  }
  return { tags: v.tags ?? [], ruleAreas: v.ruleAreas ?? {}, checkAreas: v.checkAreas ?? {} }
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const pathRe = (path) => new RegExp(`(?<![\\w.-])${escapeRe(path)}(?![\\w./-])`)

/** `lefthook.yml` hook/command pairs whose lines name `path`. */
function lefthookRuns(root, path) {
  const text = readTracked(root, 'lefthook.yml')
  if (text === null) return []
  const re = pathRe(path)
  const out = []
  let hook = ''
  let cmd = ''
  for (const line of text.split('\n')) {
    if (/^\s*#/.test(line)) continue
    hook = /^([\w-]+):\s*$/.exec(line)?.[1] ?? hook
    cmd = /^ {4}([\w-]+):\s*$/.exec(line)?.[1] ?? cmd
    if (re.test(line)) out.push(`lefthook.yml ${hook}/${cmd}`)
  }
  return out
}

/** `.claude/settings.json` hook events whose command names `path`. */
function settingsRuns(root, path) {
  const text = readTracked(root, '.claude/settings.json')
  if (text === null) return []
  const re = pathRe(path)
  const out = []
  for (const [event, entries] of Object.entries(JSON.parse(text).hooks ?? {})) {
    for (const entry of entries ?? []) {
      if ((entry.hooks ?? []).some((h) => re.test(String(h.command ?? '')))) {
        out.push(`.claude/settings.json ${event}`)
      }
    }
  }
  return out
}

/** Steps of a workflow as `{ job, name, text }`. */
function workflowSteps(text) {
  const steps = []
  let inJobs = false
  let job = ''
  let stepsIndent = -1
  for (const line of text.split('\n')) {
    if (/^jobs:\s*$/.test(line)) inJobs = true
    else if (/^\S/.test(line) && !line.startsWith('#')) inJobs = false
    const jobKey = inJobs ? /^ {2}([\w-]+):\s*$/.exec(line) : null
    if (jobKey) job = jobKey[1]
    const stepsKey = /^(\s*)steps:\s*$/.exec(line)
    if (stepsKey) stepsIndent = stepsKey[1].length
    const item = /^(\s*)-\s/.exec(line)
    if (stepsIndent >= 0 && item && [stepsIndent, stepsIndent + 2].includes(item[1].length)) {
      steps.push({ job, name: '', text: '' })
    }
    const cur = steps.at(-1)
    if (cur) {
      cur.text += `${line}\n`
      cur.name ||= /^\s*(?:-\s+)?name:\s*(.+?)\s*$/.exec(line)?.[1] ?? ''
    }
  }
  return steps
}

/** Workflow steps whose `run:` body names `path`, as one label each. */
function workflowRuns(root, workflows, path) {
  const re = pathRe(path)
  const out = []
  for (const wf of workflows) {
    const text = readTracked(root, wf)
    if (text === null) continue
    for (const step of workflowSteps(text)) {
      forEachRunStep(step.text, (block) => {
        const first = block.find((l) => l.trim() !== '') ?? ''
        if (/^\s*node\s+--test\b/.test(first)) return
        if (block.some((l) => re.test(l))) out.push(`${wf} job ${step.job} step ${step.name}`)
      })
    }
  }
  return out
}

const unique = (xs) => [...new Set(xs)].sort()

/** Every place `path` runs: lefthook hooks, workflow steps, settings events. */
export function runsOf(root, workflows, path) {
  return unique([
    ...lefthookRuns(root, path),
    ...workflowRuns(root, workflows, path),
    ...settingsRuns(root, path),
  ])
}

function guardItems(root, workflows, errors) {
  const pipeline = JSON.parse(readTracked(root, '.claude/pipeline.json') ?? '{"guards":{}}')
  const items = []
  for (const [path, def] of Object.entries(pipeline.guards ?? {})) {
    if (path === '_' || def.exempt) continue
    const text = readTracked(root, path)
    if (text === null) {
      errors.push(`${path}: guard source is missing`)
      continue
    }
    const found = text.split('\n').map(parseCheckId).filter(Boolean).at(-1)
    if (!found) {
      errors.push(`${path}: no Check-id line (add "Check-id: CHK-<AREA>-<nn> — <description>")`)
      continue
    }
    const runs = runsOf(root, workflows, path)
    items.push({ ...found, file: path, kind: 'guard', runs, tests: def.suites ?? [] })
  }
  return items
}

function workflowItems(root, workflows, errors) {
  const items = []
  for (const wf of workflows) {
    const lines = (readTracked(root, wf) ?? '').split('\n')
    let inJobs = false
    let job = ''
    lines.forEach((line, i) => {
      if (/^jobs:\s*$/.test(line)) inJobs = true
      const jobKey = inJobs ? /^ {2}([\w-]+):\s*$/.exec(line) : null
      if (jobKey) job = jobKey[1]
      const found = parseCheckId(line)
      if (!found) return
      const next = lines[i + 1] ?? ''
      const nextJob = /^ {2}([\w-]+):\s*$/.exec(next)
      const nextStep = /^\s*-\s+name:\s*["']?(.+?)["']?\s*$/.exec(next)
      if (nextJob) {
        const file = `${wf}#job:${nextJob[1]}`
        items.push({ ...found, file, kind: 'workflow-job', runs: [file], tests: [] })
      } else if (nextStep) {
        const file = `${wf}#job:${job}/step:${nextStep[1]}`
        items.push({ ...found, file, kind: 'workflow-step', runs: [file], tests: [] })
      } else {
        errors.push(`${wf}:${i + 1}: Check-id is not directly above a job key or a step name`)
      }
    })
  }
  return items
}

function scriptItems(root, workflows, scripts) {
  const items = []
  for (const path of scripts) {
    const found = (readTracked(root, path) ?? '').split('\n').map(parseCheckId).find(Boolean)
    if (found) {
      items.push({
        ...found,
        file: path,
        kind: 'script',
        runs: runsOf(root, workflows, path),
        tests: [],
      })
    }
  }
  return items
}

/** Check items from guards, workflow jobs and steps, and `.github/scripts/check-*.sh`. */
export function deriveChecks(root, errors) {
  const workflows = trackedFiles(root, [':(top,glob).github/workflows/*.yml'])
  const scripts = trackedFiles(root, [':(top,glob).github/scripts/check-*.sh'])
  return [
    ...guardItems(root, workflows, errors),
    ...workflowItems(root, workflows, errors),
    ...scriptItems(root, workflows, scripts),
  ]
}

function ruleBlocks(text) {
  const blocks = []
  let fence = false
  text.split('\n').forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence
    if (fence) {
      blocks.at(-1)?.lines.push(line)
      return
    }
    const head = RULE_HEAD_RE.exec(line)
    if (head) blocks.push({ id: head[1], title: head[2], line: i + 1, lines: [] })
    else if (/^#{1,6}\s/.test(line)) blocks.push({ id: null, lines: [] })
    else blocks.at(-1)?.lines.push(line)
  })
  return blocks.filter((b) => b.id)
}

function ruleItem(file, block, errors) {
  const where = `${file}:${block.line}`
  const checkLine = block.lines
    .map((l) => /^Check:\s*(.*)$/.exec(l)?.[1])
    .find((c) => c !== undefined)
  if (checkLine === undefined) {
    errors.push(`${where}: rule ${block.id} has no Check: line`)
    return null
  }
  const status = STATUS.find(([prefix]) => checkLine.startsWith(prefix))?.[1]
  if (!status) errors.push(`${where}: rule ${block.id} Check: line starts with no known status`)
  const checks = unique(checkLine.match(/CHK-[A-Za-z0-9-]+/g) ?? [])
  if (status === 'existing' && checks.length === 0) {
    errors.push(`${where}: rule ${block.id} existing check names no CHK id`)
  }
  return {
    id: block.id,
    title: block.title,
    file,
    line: block.line,
    checkStatus: status ?? '',
    checks,
  }
}

/** Rule items from `### R-<AREA>-<nn>` headings in CLAUDE.md and `.claude/**\/*.md`. */
export function deriveRules(root, errors) {
  const files = trackedFiles(root, [':(top)CLAUDE.md', ':(top,glob).claude/**/*.md'])
  const rules = []
  for (const file of files) {
    for (const block of ruleBlocks(readTracked(root, file) ?? '')) {
      const item = ruleItem(file, block, errors)
      if (item) rules.push(item)
    }
  }
  return rules
}

function checkIds(items, re, areas, label, errors) {
  const seen = new Map()
  for (const item of items) {
    const area = re.exec(item.id)?.[1]
    if (!area) errors.push(`${item.file}: malformed ${label} id "${item.id}"`)
    else if (!areas[area])
      errors.push(`${item.file}: ${label} id ${item.id} uses area ${area} not in vocabulary`)
    if (seen.has(item.id)) {
      errors.push(`duplicate ${label} id ${item.id} in ${seen.get(item.id)} and ${item.file}`)
    }
    seen.set(item.id, item.file)
    if (!item.description && !item.title) errors.push(`${item.file}: ${item.id} has no description`)
  }
}

const tagsOf = (id, areas) => unique(areas[id.split('-')[1]]?.tags ?? [])

/** The whole catalogue and every problem found while deriving it. */
export function buildCatalogue(root) {
  const errors = []
  const vocab = loadVocabulary(root, errors)
  const checks = deriveChecks(root, errors)
  const rules = deriveRules(root, errors)
  checkIds(checks, CHECK_RE, vocab.checkAreas, 'check', errors)
  checkIds(rules, RULE_RE, vocab.ruleAreas, 'rule', errors)
  const byId = new Map(checks.map((c) => [c.id, c]))
  for (const rule of rules) {
    for (const id of rule.checks) {
      if (!byId.has(id))
        errors.push(
          `${rule.file}:${rule.line}: rule ${rule.id} names ${id}, which no source declares`,
        )
    }
  }
  const outChecks = checks
    .map((c) => ({
      id: c.id,
      description: c.description,
      file: c.file,
      kind: c.kind,
      runs: c.runs,
      tests: c.tests,
      tags: tagsOf(c.id, vocab.checkAreas),
      enforces: unique(rules.filter((r) => r.checks.includes(c.id)).map((r) => r.id)),
    }))
    .sort((a, b) => a.id.localeCompare(b.id))
  const outRules = rules
    .map((r) => ({ ...r, tags: tagsOf(r.id, vocab.ruleAreas) }))
    .sort((a, b) => a.id.localeCompare(b.id))
  const marker = 'generated by node .claude/hooks/catalogue.mjs build; do not edit'
  return { catalogue: { _: marker, checks: outChecks, rules: outRules }, errors }
}
