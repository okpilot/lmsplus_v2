#!/usr/bin/env node

// Checks the CI reviewer's last verdict of this run on the head commit. It fails when there is
// none, or its state is not COMMENTED, CHANGES_REQUESTED or DISMISSED. A COMMENTED verdict also
// fails when a file may be unread: the lines about unread files are not the one line
// `Unread files: none`, or `.pr-head/INDEX.txt` (pr-head-files.mjs) is missing, unfinished, or
// holds a line other than `patch`, `fetched`, `deleted` or `complete`. With the other two states
// such an index, and a count of lines about unread files other than one, give one warning.
// A failed request for the reviews is retried as in pr-head-files.mjs.
//
// Usage: GH_TOKEN=<token> REPO=<owner/repo> PR_NUMBER=<n> HEAD_SHA=<sha> RUN_STARTED_AT=<time> \
//          node .github/scripts/pr-verdict-check.mjs
// Exit:  0 = the verdict passes
//        1 = a problem with the verdict, or the reviews or the index could not be read

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { argv, env, exit } from 'node:process'
import { pathToFileURL } from 'node:url'
import { get } from './pr-head-files.mjs'

const INDEX = join('.pr-head', 'INDEX.txt')
const PER_PAGE = 100

// ---------------------------------------------------------------- pure

const REQUIRED_LINE = 'Unread files: none'
const READABLE_LINE = /^(patch|fetched|deleted) /
// "unread file(s)" in any case, with any marks or digits around the words, then a colon.
const UNREAD_MENTION = /unread[^a-z]+file[^a-z]*s?[^a-z]*:/i
const BLOCKING_STATES = ['CHANGES_REQUESTED', 'DISMISSED']

/**
 * The selection of the step "Supersede older verdicts" in claude-review.yml, limited to reviews
 * submitted since `runStartedAt`. An unreadable time selects nothing.
 */
function lastVerdict({ reviews, headSha, runStartedAt }) {
  return reviews.findLast(
    (review) =>
      review.user?.login === 'github-actions[bot]' &&
      review.commit_id === headSha &&
      (review.body ?? '').startsWith('<!-- claude-review-verdict -->') &&
      Date.parse(review.submitted_at) >= Date.parse(runStartedAt),
  )
}

function indexProblem(index) {
  if (index === null) return `${INDEX} is missing`
  const lines = index.split('\n').filter(Boolean)
  if (lines.pop() !== 'complete') return `${INDEX} is unfinished: its last line is not "complete"`
  const unread = lines.find((line) => !READABLE_LINE.test(line))
  return unread === undefined ? null : `${INDEX} reports an unread file: ${unread}`
}

function unreadLines(body) {
  const lines = body.split('\n').map((line) => line.trim())
  return lines.filter((line) => UNREAD_MENTION.test(line))
}

function bodyProblem(body) {
  const unread = unreadLines(body)
  if (unread.length === 1 && unread[0] === REQUIRED_LINE) return null
  const found = unread.join(' | ') || 'no such line'
  return `the verdict does not block and needs the one line "${REQUIRED_LINE}", but has: ${found}`
}

function findProblem(input) {
  const verdict = lastVerdict(input)
  if (!verdict) return `no verdict review on ${input.headSha} since ${input.runStartedAt}`
  const { state, body } = verdict
  if (BLOCKING_STATES.includes(state)) return null
  if (state !== 'COMMENTED') return `the verdict has the unexpected state ${state}`
  return bodyProblem(body) ?? indexProblem(input.index)
}

/** null when the verdict of this run on `headSha` may stand; otherwise the reason it may not. */
export function verdictProblem(input) {
  const problem = findProblem(input)
  return problem && `${problem}. Re-run the job or push a new commit.`
}

/** The problems beside a verdict that blocks or is dismissed, as one text, or null. */
export function verdictWarning(input) {
  const verdict = lastVerdict(input)
  if (!BLOCKING_STATES.includes(verdict?.state)) return null
  const count = unreadLines(verdict.body).length
  const lineProblem =
    count === 1 ? null : `the verdict needs one line about unread files, but has ${count}`
  return [lineProblem, indexProblem(input.index)].filter(Boolean).join('; ') || null
}

// ---------------------------------------------------------------- I/O

async function listReviews({ repo, pr, token }) {
  const reviews = []
  for (let page = 1; ; page++) {
    const {
      ok,
      status,
      body: batch,
    } = await get(
      `https://api.github.com/repos/${repo}/pulls/${pr}/reviews?per_page=${PER_PAGE}&page=${page}`,
      { token, accept: 'application/vnd.github+json', read: (res) => res.json() },
    )
    if (!ok) throw new Error(`pulls/reviews page ${page} failed: ${status}`)
    reviews.push(...batch)
    if (batch.length < PER_PAGE) return reviews
  }
}

/** null only when the file is missing; any other read error throws. */
async function readIndex() {
  try {
    return await readFile(INDEX, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
}

/** `{ problem, warning }` for the PR in the environment; each is a text or null. */
export async function main() {
  const { GH_TOKEN: token, REPO: repo, PR_NUMBER: pr, HEAD_SHA: headSha } = env
  const index = await readIndex()
  const reviews = await listReviews({ repo, pr, token })
  const input = { reviews, headSha, index, runStartedAt: env.RUN_STARTED_AT }
  return { problem: verdictProblem(input), warning: verdictWarning(input) }
}

/** Workflow-command data: https://docs.github.com/en/actions/reference/workflow-commands-for-github-actions */
function annotate(command, message) {
  const data = message.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')
  console.log(`::${command}::${data}`)
}

function fail(reason) {
  annotate('error', reason)
  exit(1)
}

if (argv[1] && import.meta.url === pathToFileURL(argv[1]).href) {
  main().then(
    ({ problem, warning }) => {
      if (warning) annotate('warning', warning)
      if (problem) fail(problem)
    },
    (err) => fail(err.message),
  )
}
