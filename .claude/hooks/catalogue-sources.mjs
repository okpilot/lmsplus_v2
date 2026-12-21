// Derivation for the rules and checks catalogue (docs/decisions.md Decision 350). Imported by
// catalogue.mjs; not a guard and not a suite. Pure of CLI concerns: every problem is returned in
// `errors`, nothing exits.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { RUN_LINE_RE, runText } from './ci-run-steps.mjs'

const MAX_BUFFER = 64 * 1024 * 1024
const CHECK_ID_RE = /^\s*(?:\/\/|#)\s*Check-id:\s*(\S+)(?:\s+[—-]\s*(.*?))?\s*$/
const CHECK_RE = /^CHK-([A-Z]+)-\d{2}$/
const RULE_RE = /^R-([A-Z]+)-\d{2}$/
const RULE_HEAD_RE = /^ {0,3}###\s+(R-\S+)\s*(.*)$/
const FIELD_LINE_RE = /^(?:Rule|Why|Check|Derive|Sources):/
/** A `Rule:` or `Check:` label that is not at the first column: indent, list marker, quote or bold. */
const OFFSET_FIELD_RE = /^\s*(?:(?:[-*+>]|\d+[.)])\s*)*(?:\*\*)?(Rule|Check)(?:\*\*)?:/
const HEADING_RE = /^ {0,3}(#{1,6})(?:[ \t]|$)/
const FENCE_OPEN_RE = /^ {0,3}(`{3,}(?!.*`)|~{3,})/
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/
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

/** Strip one pair of surrounding `"` or `'`. */
const unquote = (s) => s.replace(/^(["'])(.*)\1$/, '$2')

/** Parsed JSON, or null with the problem added to `errors` once. */
function parseJson(text, path, errors) {
  try {
    return JSON.parse(text)
  } catch (err) {
    const msg = `${path}: malformed JSON (${err.message})`
    if (!errors.includes(msg)) errors.push(msg)
    return null
  }
}

/** The last `Check-id:` line of a source file, or undefined. */
const lastCheckId = (text) => text.split('\n').map(parseCheckId).filter(Boolean).at(-1)

/** `{ id, description }` of a `Check-id:` comment line, or null. */
export function parseCheckId(line) {
  const m = CHECK_ID_RE.exec(line)
  return m ? { id: m[1], description: m[2] ?? '' } : null
}

/** The vocabulary file's parsed content; a missing or malformed file is an error. */
export function loadVocabulary(root, errors) {
  const path = '.claude/catalogue/vocabulary.json'
  const empty = { tags: [], ruleAreas: {}, checkAreas: {} }
  const text = readTracked(root, path)
  if (text === null) {
    errors.push(`${path}: missing`)
    return empty
  }
  const v = parseJson(text, path, errors)
  if (v === null) return empty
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
function settingsRuns(root, path, errors) {
  const file = '.claude/settings.json'
  const text = readTracked(root, file)
  if (text === null) return []
  const settings = parseJson(text, file, errors)
  if (settings === null) return []
  const re = pathRe(path)
  const out = []
  for (const [event, entries] of Object.entries(settings.hooks ?? {})) {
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
      cur.name ||= unquote(/^\s*(?:-\s+)?name:\s*(.+?)\s*$/.exec(line)?.[1] ?? '')
    }
  }
  return steps
}

const COMMAND_SEP_RE = /&&|;|\|\|/
const TEST_COMMAND_RE = /^\s*node\s+--test\b/

/** Commands of a step's `run:` body: a folded body joins with spaces first, a literal one splits on newline. */
function stepCommands(stepText) {
  const lines = stepText.split('\n')
  const at = lines.findIndex((l) => !/^\s*#/.test(l) && RUN_LINE_RE.test(l))
  if (at === -1) return []
  const m = RUN_LINE_RE.exec(lines[at])
  return runText(lines, at, m[1].length, m[2])
    .split('\n')
    .flatMap((l) => l.split(COMMAND_SEP_RE))
}

/**
 * Workflow steps with a `run:` command that names `path`, as one label each. A run body is split
 * into commands on newline, `&&`, `;` and `||`; a `node --test` command never counts. Not handled:
 * `\` line continuations, separators inside quotes, pipes.
 */
function workflowRuns(root, workflows, path) {
  const re = pathRe(path)
  const out = []
  for (const wf of workflows) {
    const text = readTracked(root, wf)
    if (text === null) continue
    for (const step of workflowSteps(text)) {
      const commands = stepCommands(step.text)
      if (commands.some((c) => !TEST_COMMAND_RE.test(c) && re.test(c)))
        out.push(`${wf} job ${step.job} step ${step.name}`)
    }
  }
  return out
}

const unique = (xs) => [...new Set(xs)].sort()

/** Every place `path` runs: lefthook hooks, workflow steps, settings events. */
export function runsOf(root, workflows, path, errors = []) {
  return unique([
    ...lefthookRuns(root, path),
    ...workflowRuns(root, workflows, path),
    ...settingsRuns(root, path, errors),
  ])
}

function guardItems(root, workflows, errors) {
  const file = '.claude/pipeline.json'
  const text = readTracked(root, file)
  const pipeline = (text === null ? null : parseJson(text, file, errors)) ?? { guards: {} }
  const items = []
  for (const [path, def] of Object.entries(pipeline.guards ?? {})) {
    if (path === '_' || def.exempt) continue
    const text = readTracked(root, path)
    if (text === null) {
      errors.push(`${path}: guard source is missing`)
      continue
    }
    const found = lastCheckId(text)
    if (!found) {
      errors.push(`${path}: no Check-id line (add "Check-id: CHK-<AREA>-<nn> — <description>")`)
      continue
    }
    const runs = runsOf(root, workflows, path, errors)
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
      const nextStep = /^\s*-\s+name:\s*(.+?)\s*$/.exec(next)
      if (nextJob) {
        const file = `${wf}#job:${nextJob[1]}`
        items.push({ ...found, file, kind: 'workflow-job', runs: [file], tests: [] })
      } else if (nextStep) {
        const file = `${wf}#job:${job}/step:${unquote(nextStep[1])}`
        items.push({ ...found, file, kind: 'workflow-step', runs: [file], tests: [] })
      } else {
        errors.push(`${wf}:${i + 1}: Check-id is not directly above a job key or a step name`)
      }
    })
  }
  return items
}

function scriptItems(root, workflows, scripts, errors) {
  const items = []
  for (const path of scripts) {
    const found = lastCheckId(readTracked(root, path) ?? '')
    if (found) {
      items.push({
        ...found,
        file: path,
        kind: 'script',
        runs: runsOf(root, workflows, path, errors),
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
    ...scriptItems(root, workflows, scripts, errors),
  ]
}

function ruleBlocks(text, file, errors) {
  const blocks = []
  let fence = null
  let fenceLine = 0
  text.split('\n').forEach((line, i) => {
    if (fence) {
      const close = FENCE_CLOSE_RE.exec(line)?.[1]
      if (close?.[0] === fence[0] && close.length >= fence.length) fence = null
      return
    }
    const open = FENCE_OPEN_RE.exec(line)?.[1]
    if (open) {
      fence = open
      fenceLine = i + 1
      blocks.at(-1)?.lines.push('')
      return
    }
    const level = HEADING_RE.exec(line)?.[1].length
    const head = RULE_HEAD_RE.exec(line)
    if (head) blocks.push({ id: head[1], title: head[2], line: i + 1, lines: [] })
    else if (level && level <= 3) blocks.push({ id: null, lines: [] })
    else blocks.at(-1)?.lines.push(line)
  })
  if (fence) errors.push(`${file}:${fenceLine}: unclosed code fence`)
  return blocks.filter((b) => b.id)
}

/** The text of a block's first `<name>:` line, or undefined. */
const fieldOf = (block, name) =>
  block.lines
    .find((l) => l.startsWith(`${name}:`))
    ?.slice(name.length + 1)
    .trim()

/** Each of a block's `Rule:` and `Check:` fields is one physical line, at most once. */
function fieldLineErrors(file, block, errors) {
  const where = `${file}:${block.line}: rule ${block.id}`
  for (const l of block.lines) {
    const label = OFFSET_FIELD_RE.exec(l)?.[1]
    if (label && !l.startsWith(`${label}:`)) {
      errors.push(`${where} ${label}: line must start at the first column`)
    }
  }
  for (const name of ['Rule', 'Check']) {
    const at = block.lines.flatMap((l, i) => (l.startsWith(`${name}:`) ? [i] : []))
    if (at.length > 1) errors.push(`${where} has more than one ${name}: line`)
    const next = at.map((i) => block.lines[i + 1] ?? '')
    if (next.some((l) => l.trim() && !FIELD_LINE_RE.test(l) && !HEADING_RE.test(l))) {
      errors.push(`${where} ${name}: text must be on one line`)
    }
  }
}

function ruleItem(file, block, errors) {
  const where = `${file}:${block.line}`
  const checkLine = fieldOf(block, 'Check')
  if (checkLine === undefined) {
    errors.push(`${where}: rule ${block.id} has no Check: line`)
    return null
  }
  const rule = fieldOf(block, 'Rule')
  if (!rule) errors.push(`${where}: rule ${block.id} has no Rule: line`)
  const status = STATUS.find(([prefix]) => checkLine.startsWith(prefix))?.[1]
  if (!status) errors.push(`${where}: rule ${block.id} Check: line starts with no known status`)
  const named = unique(checkLine.match(/CHK-[A-Za-z0-9-]+/g) ?? [])
  if (status === 'existing' && named.length === 0) {
    errors.push(`${where}: rule ${block.id} existing check names no CHK id`)
  }
  if (status === 'not mechanisable' && named.length > 0) {
    errors.push(`${where}: rule ${block.id} not-mechanisable check names a CHK id`)
  }
  const checks = status === 'existing' ? named : []
  return {
    id: block.id,
    title: block.title,
    rule: rule ?? '',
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
    for (const block of ruleBlocks(readTracked(root, file) ?? '', file, errors)) {
      fieldLineErrors(file, block, errors)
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

function ruleLinkErrors(rules, checks, errors) {
  const ids = new Set(checks.map((c) => c.id))
  for (const rule of rules) {
    for (const id of rule.checks) {
      if (!ids.has(id)) {
        const at = `${rule.file}:${rule.line}`
        errors.push(`${at}: rule ${rule.id} names ${id}, which no source declares`)
      }
    }
  }
}

function outputChecks(checks, rules, vocab) {
  return checks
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
}

function outputRules(rules, vocab) {
  return rules
    .map((r) => ({ ...r, tags: tagsOf(r.id, vocab.ruleAreas) }))
    .sort((a, b) => a.id.localeCompare(b.id))
}

/** The whole catalogue and every problem found while deriving it. */
export function buildCatalogue(root) {
  const errors = []
  const vocab = loadVocabulary(root, errors)
  const checks = deriveChecks(root, errors)
  const rules = deriveRules(root, errors)
  checkIds(checks, CHECK_RE, vocab.checkAreas, 'check', errors)
  checkIds(rules, RULE_RE, vocab.ruleAreas, 'rule', errors)
  ruleLinkErrors(rules, checks, errors)
  const marker =
    'generated by node .claude/hooks/catalogue.mjs build; do not edit; to look up a rule or a check run: node .claude/hooks/catalogue.mjs q (lists the categories), then q <category>'
  const catalogue = {
    _: marker,
    checks: outputChecks(checks, rules, vocab),
    rules: outputRules(rules, vocab),
  }
  return { catalogue, errors }
}
