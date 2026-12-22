#!/usr/bin/env node

// Mechanical guard for integration and e2e test cleanup. Three rules, TypeScript API (no type info).
//
//   B1 cleanup-select     `.update()`/`.delete()` on a `.from(...)` chain with no `.select(` in a
//                         cleanup context: an afterAll/afterEach callback (incl. `test.afterEach`),
//                         a `finally` block, a function named /clean|teardown|purge/i, or a file
//                         named cleanup|teardown. Baselined (grandfathered rows).
//   B2 rpc-cast           `x as T` where x is `data` taken from an awaited `.rpc(...)` call (or of a
//                         destructured/stored `data`, or `<rpc chain>.data`) with no earlier
//                         guard on <id> in the same function (lexical, a floor):
//                         expect(id).not.toBeNull()/.toBeTruthy(), Array.isArray(id), typeof id ===
//                         or !== a primitive (string|number|boolean|bigint|symbol), id !== null /
//                         != null, or if (id === null | == null | !id | typeof id !== prim) throw;
//                         || of these counts. `as const`, `as never` and a terminal
//                         `as unknown` are ignored.
//                         Zero baseline.
//   B3 cleanup-isolation  an afterAll/afterEach body, or a function named /clean|teardown|purge/i
//                         outside cleanup|teardown-named files, with 2+ steps (try statements or
//                         statements awaiting .update/.delete/.insert/.upsert/.rpc/auth.admin.*, found
//                         through if/loops/switch/blocks) where a non-try DML step has no `X.push(`
//                         in the step or any later statement of the same list that reads the
//                         step's binding, whose X a later throw or expect(X) reads, or a try block
//                         awaits DML without an `if`/`expect` that reads the error (`error`
//                         binding, its alias, or `<id>.error`) and throws, expects or
//                         accumulates (supabase-js returns errors, so a catch alone never fires).
//                         Zero baseline.
//
// Usage:  node .claude/hooks/check-test-cleanup-guards.mjs --staged <files...>   (pre-commit)
//         node .claude/hooks/check-test-cleanup-guards.mjs --all                  (CI; tracked files)
//         node .claude/hooks/check-test-cleanup-guards.mjs --update-baseline      (human only)
// Exit:   0 clean | 1 finding or stale baseline row | 2 could not run
// Known limits: B2 ignores (x as unknown) as T, <T>x and res.data of a stored rpc result (a floor); B1 occurrence-index drift; B1 key churns on file rename or reformat; B1 baseline keys a hit by the trimmed line of its `.delete`/`.update` token + index, so a same-file fix plus a new violation can swap places; helperHits flags an awaited cleanup helper after a throwing statement, but a helper body in a cleanup/teardown-named file is not step-checked; the helper check covers hooks only and counts only an awaited `cleanupReferenceData` as a throwing statement; B2 taint and guard search are function-wide by name (a same-named binding in a sibling block, or any earlier null/typeof comparison, satisfies it); cleanupTestData's end-of-call throw is not counted as throwing; a helper BEFORE a DML step is not checked; the helper check looks only at the same statement list; DML in a loop body counts as one step; DML in catch/finally is not checked; if/else and switch branches count as separate steps; any awaited .delete/.update/.insert/.upsert counts as DML (no .from( required); B2 accepts `data === null` / `data == null` only with the literal on the right; only awaited .update/.delete/.insert/.upsert/.rpc/auth.admin.* calls and try statements are steps; cleanup functions declared as class fields or named function expressions inside an initializer are not detected; DML inside a callback (Promise.all(ids.map(...))) is not a step; a step that pushes its error and then rethrows is not detected; any later throw/expect that reads the accumulator counts as the final check; B2 does not see a property/element read off an inline rpc chain (`(await a.rpc('f')).data[0] as Row`); DML awaited inside an if/loop/switch condition or head is not a step; B2 taints declarations only, not assignment destructuring; B1 flags `storage.from(b).update/remove` (no live instance; fix or baseline when one appears); an `if` that reads the error and throws counts regardless of polarity; no reviewer is told to check them.
// Baseline `.claude/test-guard-baseline.json` holds B1 rows only, key
// `B1:<path>@<sha16 of trimmed line>#<occurrence index>`. Enforcement never writes it; staged
// mode skips the stale-row check.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const BASELINE = '.claude/test-guard-baseline.json'
const SCOPES = [
  'packages/db/src/__integration__/',
  'apps/web/e2e/',
  'apps/web/lib/integration-support/',
]
const FLAGS = new Set(['--all', '--staged', '--update-baseline'])
const DML = new Set(['update', 'delete', 'insert', 'upsert'])
const HOOKS = new Set(['afterAll', 'afterEach'])
const CLEAN_NAME = /clean|teardown|purge/i

// A linked worktree has no node_modules: fall back to the main checkout's typescript.
async function loadTypescript() {
  try {
    return (await import('typescript')).default
  } catch (first) {
    try {
      const here = dirname(fileURLToPath(import.meta.url))
      const common = execFileSync(
        'git',
        ['rev-parse', '--path-format=absolute', '--git-common-dir'],
        {
          cwd: here,
          encoding: 'utf8',
        },
      ).trim()
      return createRequire(join(dirname(common), 'package.json'))('typescript')
    } catch {
      console.error(
        `✖ test-cleanup-guards: cannot import 'typescript' (${first.message}). Run pnpm install.`,
      )
      process.exit(2)
    }
  }
}
const ts = await loadTypescript()

const inScope = (p) =>
  /\.ts$/.test(p) &&
  !/(?:^|\/)node_modules\//.test(p) &&
  !p.startsWith('.claude/worktrees/') &&
  (/\.integration\.test\.ts$/.test(p) || SCOPES.some((s) => p.startsWith(s)))

const B3_WHY = {
  hook: 'after* hook with 2+ cleanup steps',
  fn: 'clean/teardown/purge function with 2+ cleanup steps',
  helper: 'cleanup helper after a throwing statement',
}

const MSG = {
  B1: (loc) =>
    `B1 cleanup-select: ${loc} .delete()/.update() in a cleanup context must chain .select('id') — Supabase returns 200 with zero rows on a filter miss or RLS block. Chain .select('id'); the baseline only shrinks.`,
  B2: (loc) =>
    `B2 rpc-cast: ${loc} cast of .rpc() data without a runtime guard — a shape regression throws an opaque TypeError. Add expect(data).not.toBeNull() or Array.isArray(data) before the cast.`,
  B3: (loc, trigger) =>
    `B3 cleanup-isolation: ${loc} ${B3_WHY[trigger] ?? B3_WHY.hook}: ${trigger === 'helper' ? 'this awaited cleanup helper is not in its own try/catch pushing its error' : 'this awaited DML is neither in its own try/catch that reads and checks { error } nor error-pushed'} — a throw here skips every later step and leaks rows. Wrap it in try/catch pushing to errors and throw the joined errors once at the end.`,
}

// ---------------------------------------------------------------- AST helpers

const isFn = (n) =>
  ts.isFunctionDeclaration(n) ||
  ts.isFunctionExpression(n) ||
  ts.isArrowFunction(n) ||
  ts.isMethodDeclaration(n)

/** Method names of a call chain below `node`, e.g. a.from().delete() -> [delete, from]. */
function receiverNames(call) {
  const names = []
  let cur = call
  for (;;) {
    if (ts.isCallExpression(cur)) cur = cur.expression
    else if (ts.isPropertyAccessExpression(cur)) {
      names.push(cur.name.text)
      cur = cur.expression
    } else if (ts.isParenthesizedExpression(cur) || ts.isAwaitExpression(cur)) cur = cur.expression
    else if (ts.isNonNullExpression(cur)) cur = cur.expression
    else break
  }
  return names
}

/** Method names chained ABOVE `call` (after it). */
function outerNames(call) {
  const names = []
  let cur = call
  for (;;) {
    const pa = cur.parent
    if (pa && ts.isPropertyAccessExpression(pa) && pa.expression === cur) {
      const outer = pa.parent
      if (outer && ts.isCallExpression(outer) && outer.expression === pa) {
        names.push(pa.name.text)
        cur = outer
        continue
      }
      names.push(pa.name.text)
    }
    break
  }
  return names
}

const calleeName = (call) => {
  const e = call.expression
  if (ts.isIdentifier(e)) return e.text
  if (ts.isPropertyAccessExpression(e)) return e.name.text
  return null
}

/** afterAll(...)/afterEach(...)/test.afterEach(...) */
const isHookCall = (n) => ts.isCallExpression(n) && HOOKS.has(calleeName(n) ?? '')

function fnName(n) {
  if (n.name && ts.isIdentifier(n.name)) return n.name.text
  const p = n.parent
  if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text
  if (p && ts.isPropertyAssignment(p) && ts.isIdentifier(p.name)) return p.name.text
  return null
}

function inCleanupContext(node, fileIsCleanup) {
  if (fileIsCleanup) return true
  for (let n = node; n; n = n.parent) {
    if (isFn(n)) {
      const nm = fnName(n)
      if (nm && CLEAN_NAME.test(nm)) return true
      if (n.parent && isHookCall(n.parent) && n.parent.arguments.includes(n)) return true
    }
    if (ts.isBlock(n) && n.parent && ts.isTryStatement(n.parent) && n.parent.finallyBlock === n)
      return true
  }
  return false
}

// ---------------------------------------------------------------- rules

function ruleB1(sf, rel, out) {
  const fileIsCleanup = /(?:cleanup|teardown)/i.test(rel.split('/').pop())
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const nm = n.expression.name.text
      if (
        (nm === 'update' || nm === 'delete') &&
        receiverNames(n.expression.expression).includes('from') &&
        !outerNames(n).includes('select') &&
        inCleanupContext(n, fileIsCleanup)
      )
        out.push({ rule: 'B1', node: n.expression.name })
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
}

const hasRpc = (expr) => {
  let found = false
  const v = (n) => {
    if (found) return
    if (ts.isCallExpression(n) && calleeName(n) === 'rpc') found = true
    else ts.forEachChild(n, v)
  }
  v(expr)
  return found
}

const strip = (e) => {
  let c = e
  while (ts.isParenthesizedExpression(c) || ts.isNonNullExpression(c)) c = c.expression
  return c
}

/** `await <rpc chain>` after stripping parens. */
const isAwaitedRpc = (e) => {
  const s = strip(e)
  return ts.isAwaitExpression(s) && hasRpc(s.expression)
}

const scopeOf = (n) => {
  for (let p = n.parent; p; p = p.parent) if (isFn(p) || ts.isSourceFile(p)) return p
  return null
}

function containsId(node, id) {
  let hit = false
  const v = (n) => {
    if (hit) return
    if (ts.isIdentifier(n) && n.text === id) {
      const pa = n.parent
      const isName =
        pa && (ts.isPropertyAccessExpression(pa) || ts.isPropertyAssignment(pa)) && pa.name === n
      if (!isName) hit = true
    } else ts.forEachChild(n, v)
  }
  v(node)
  return hit
}

const PRIMS = new Set(['string', 'number', 'boolean', 'bigint', 'symbol'])

const isIdent = (e, id) => {
  const c = strip(e)
  return ts.isIdentifier(c) && c.text === id
}
const isNullLit = (e) => strip(e).kind === ts.SyntaxKind.NullKeyword

/** `typeof <id> <op> '<prim>'` with prim not object/function. */
function typeofPrim(n, id) {
  if (!ts.isBinaryExpression(n)) return false
  const [a, b] = [strip(n.left), strip(n.right)]
  const t = ts.isTypeOfExpression(a) ? a : ts.isTypeOfExpression(b) ? b : null
  const lit = t === a ? b : a
  return !!t && isIdent(t.expression, id) && ts.isStringLiteral(lit) && PRIMS.has(lit.text)
}

/** `<id> === null`, `<id> == null`, `!<id>` or `typeof <id> !== '<prim>'`. */
function negativeTest(e, id) {
  const c = strip(e)
  if (ts.isPrefixUnaryExpression(c) && c.operator === ts.SyntaxKind.ExclamationToken)
    return isIdent(c.operand, id)
  if (!ts.isBinaryExpression(c)) return false
  const op = c.operatorToken.kind
  if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken)
    return isIdent(c.left, id) && isNullLit(c.right)
  if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken) return typeofPrim(c, id)
  return false
}

function anyDisjunct(e, id) {
  const c = strip(e)
  if (ts.isBinaryExpression(c) && c.operatorToken.kind === ts.SyntaxKind.BarBarToken)
    return anyDisjunct(c.left, id) || anyDisjunct(c.right, id)
  return negativeTest(c, id)
}

const throwsDirectly = (s) =>
  ts.isThrowStatement(s) || (ts.isBlock(s) && s.statements.some((x) => ts.isThrowStatement(x)))

/** `expect(...)` chain: { arg, names } with the matcher names, or null. */
function expectChain(call) {
  const names = []
  let cur = call
  for (;;) {
    if (ts.isCallExpression(cur)) {
      if (ts.isIdentifier(cur.expression) && cur.expression.text === 'expect')
        return { arg: cur.arguments[0], names }
      cur = cur.expression
    } else if (ts.isPropertyAccessExpression(cur)) {
      names.push(cur.name.text)
      cur = cur.expression
    } else return null
  }
}

function acceptedGuard(n, id) {
  if (ts.isCallExpression(n)) {
    const c = n.expression
    if (
      ts.isPropertyAccessExpression(c) &&
      c.name.text === 'isArray' &&
      ts.isIdentifier(c.expression) &&
      c.expression.text === 'Array'
    )
      return n.arguments.some((a) => isIdent(a, id))
    const ch = expectChain(n)
    if (!ch?.arg || ch.names.length === 0) return false
    const arg = strip(ch.arg)
    if (isIdent(arg, id)) {
      const m = ch.names
      return (
        (m.includes('toBeNull') && m.includes('not')) ||
        (m.includes('toBeTruthy') && !m.includes('not'))
      )
    }
    return false
  }
  if (ts.isBinaryExpression(n)) {
    const op = n.operatorToken.kind
    if (typeofPrim(n, id)) return true
    return (
      (op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
        op === ts.SyntaxKind.ExclamationEqualsToken) &&
      isIdent(n.left, id) &&
      isNullLit(n.right)
    )
  }
  if (ts.isIfStatement(n)) return throwsDirectly(n.thenStatement) && anyDisjunct(n.expression, id)
  return false
}

function guarded(scope, id, pos) {
  let ok = false
  const v = (n) => {
    if (ok || n.pos >= pos) return
    if (n.end <= pos && acceptedGuard(n, id)) ok = true
    if (!ok) ts.forEachChild(n, v)
  }
  v(scope)
  return ok
}

/** `fn` declares `id`: a parameter (incl. destructured), or a var/let/const/catch variable in its body outside nested functions. */
function declaresId(fn, id) {
  const inPattern = (nm) => {
    if (ts.isIdentifier(nm)) return nm.text === id
    if (ts.isObjectBindingPattern(nm) || ts.isArrayBindingPattern(nm))
      return nm.elements.some((el) => !ts.isOmittedExpression(el) && inPattern(el.name))
    return false
  }
  if (!ts.isSourceFile(fn) && fn.parameters.some((p) => inPattern(p.name))) return true
  let hit = false
  const v = (n) => {
    if (hit || (isFn(n) && n !== fn)) return
    if ((ts.isVariableDeclaration(n) || ts.isBindingElement(n)) && inPattern(n.name)) hit = true
    else ts.forEachChild(n, v)
  }
  if (ts.isSourceFile(fn)) v(fn)
  else if (fn.body) v(fn.body)
  return hit
}

function ruleB2(sf, out) {
  const taints = [] // { id, scope, pos }
  const collect = (n) => {
    if (ts.isVariableDeclaration(n) && n.initializer) {
      const init = strip(n.initializer)
      if (ts.isObjectBindingPattern(n.name) && isAwaitedRpc(init)) {
        for (const el of n.name.elements) {
          const prop = el.propertyName ?? el.name
          if (ts.isIdentifier(prop) && prop.text === 'data' && ts.isIdentifier(el.name))
            taints.push({ id: el.name.text, scope: scopeOf(n), pos: n.end })
        }
      } else if (
        ts.isIdentifier(n.name) &&
        ts.isPropertyAccessExpression(init) &&
        init.name.text === 'data' &&
        (isAwaitedRpc(init.expression) || hasRpc(init.expression))
      )
        taints.push({ id: n.name.text, scope: scopeOf(n), pos: n.end })
    }
    ts.forEachChild(n, collect)
  }
  collect(sf)

  const root = (e) => {
    let c = strip(e)
    while (ts.isPropertyAccessExpression(c) || ts.isElementAccessExpression(c))
      c = strip(c.expression)
    return c
  }
  const visit = (n) => {
    if (ts.isAsExpression(n)) {
      const t = n.type
      const widening = t.kind === ts.SyntaxKind.UnknownKeyword && !ts.isAsExpression(n.parent)
      const benign = widening || t.kind === ts.SyntaxKind.NeverKeyword || t.getText(sf) === 'const'
      if (!benign) {
        const e = strip(n.expression)
        const r = root(e)
        let bare = false
        if (ts.isIdentifier(r)) {
          // innermost enclosing scope that declared this id before the cast
          for (let s = scopeOf(n); s; s = scopeOf(s)) {
            const t0 = taints.find((x) => x.id === r.text && x.scope === s && x.pos <= n.pos)
            if (t0) {
              bare = !guarded(s, r.text, n.pos)
              break
            }
            if (!taints.some((x) => x.id === r.text && x.scope === s) && declaresId(s, r.text))
              break
          }
        } else if (
          ts.isPropertyAccessExpression(e) &&
          e.name.text === 'data' &&
          (isAwaitedRpc(e.expression) || hasRpc(e.expression))
        )
          bare = true
        if (bare) out.push({ rule: 'B2', node: n })
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
}

// `.rpc(...)` or `<x>.auth.admin.<m>(...)` callee: a step like DML.
const rpcOrAuthAdmin = (callee) => {
  if (callee.name.text === 'rpc') return true
  const admin = callee.expression
  return (
    ts.isPropertyAccessExpression(admin) &&
    admin.name.text === 'admin' &&
    ts.isPropertyAccessExpression(admin.expression) &&
    admin.expression.name.text === 'auth'
  )
}

// DML nested in a callback (a `step(label, async () => ...)` helper) is that helper's to isolate.
const dmlAwait = (stmt) => {
  let hit = false
  const v = (n) => {
    if (hit || isFn(n) || ts.isTryStatement(n)) return
    if (ts.isAwaitExpression(n)) {
      const w = (m) => {
        if (hit || isFn(m) || ts.isTryStatement(m)) return
        if (
          ts.isCallExpression(m) &&
          ts.isPropertyAccessExpression(m.expression) &&
          (DML.has(m.expression.name.text) || rpcOrAuthAdmin(m.expression))
        )
          hit = true
        else ts.forEachChild(m, w)
      }
      w(n.expression)
    } else ts.forEachChild(n, v)
  }
  v(stmt)
  return hit
}

// A non-try statement that awaits a cleanup helper (callee name matches CLEAN_NAME).
const helperAwait = (stmt) => {
  let hit = false
  const v = (n) => {
    if (hit || isFn(n) || ts.isTryStatement(n)) return
    if (ts.isAwaitExpression(n)) {
      const e = strip(n.expression)
      if (ts.isCallExpression(e) && CLEAN_NAME.test(calleeName(e) ?? '')) hit = true
    }
    if (!hit) ts.forEachChild(n, v)
  }
  v(stmt)
  return hit
}

/**
 * The try block awaits DML but a call has no `error` binding read in `if (...)` / `expect(...)`.
 * Every awaited call needs its own binding (`{ error }`, alias, or `const r` read as `r.error`; bare `r` does not count).
 */
function tryUnchecked(tryStmt, body) {
  const dml = tryStmt.tryBlock.statements.some(dmlAwait)
  if (!dml) return false
  const calls = []
  const collect = (n) => {
    if (isFn(n)) return
    if (ts.isAwaitExpression(n) && dmlAwait(n)) {
      const p = n.parent
      const names = new Set()
      const objs = new Set()
      if (ts.isVariableDeclaration(p) && p.initializer === n) {
        if (ts.isIdentifier(p.name)) objs.add(p.name.text)
        else if (ts.isObjectBindingPattern(p.name))
          for (const el of p.name.elements)
            if (ts.isIdentifier(el.name) && (el.propertyName ?? el.name).text === 'error')
              names.add(el.name.text)
      }
      calls.push({ names, objs })
    }
    ts.forEachChild(n, collect)
  }
  collect(tryStmt.tryBlock)
  const reads = (e, { names, objs }) => {
    let hit = false
    const v = (n) => {
      if (hit) return
      if (
        ts.isIdentifier(n) &&
        names.has(n.text) &&
        !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)
      )
        hit = true
      else if (
        ts.isPropertyAccessExpression(n) &&
        n.name.text === 'error' &&
        ts.isIdentifier(n.expression) &&
        objs.has(n.expression.text)
      )
        hit = true
      else ts.forEachChild(n, v)
    }
    v(e)
    return hit
  }
  const conds = []
  const find = (n) => {
    if (isFn(n)) return
    if (ts.isIfStatement(n) && failsLoudly(n.thenStatement, body)) conds.push(n.expression)
    else if (
      ts.isCallExpression(n) &&
      ts.isIdentifier(n.expression) &&
      n.expression.text === 'expect'
    )
      conds.push(...n.arguments)
    ts.forEachChild(n, find)
  }
  find(tryStmt.tryBlock)
  const checked = calls.every(
    (c) => c.names.size + c.objs.size > 0 && conds.some((e) => reads(e, c)),
  )
  if (!checked) return true
  const cb = tryStmt.catchClause?.block
  return !(cb && pushTargets(cb).some((p) => finalCheck(body, p.id, p.end)))
}

/** `stmt` throws, calls `expect(`, or pushes to an array a later throw/expect reads. */
function failsLoudly(stmt, body) {
  let ok = false
  const v = (n) => {
    if (ok) return
    if (ts.isThrowStatement(n)) ok = true
    else if (
      ts.isCallExpression(n) &&
      ts.isIdentifier(n.expression) &&
      n.expression.text === 'expect'
    )
      ok = true
    else if (isPush(n) && finalCheck(body, n.expression.expression.text, n.end)) ok = true
    if (!ok) ts.forEachChild(n, v)
  }
  v(stmt)
  return ok
}

const isPush = (n) =>
  ts.isCallExpression(n) &&
  ts.isPropertyAccessExpression(n.expression) &&
  n.expression.name.text === 'push' &&
  ts.isIdentifier(n.expression.expression)

/** Identifier names X in `X.push(...)` anywhere in `node`. */
function pushTargets(node) {
  const ids = []
  const v = (n) => {
    if (isPush(n)) ids.push({ id: n.expression.expression.text, end: n.end })
    ts.forEachChild(n, v)
  }
  v(node)
  return ids
}

const isCall = (e, name) => ts.isCallExpression(e) && calleeName(e) === name

/** A statement that is `throw …` or a block whose last statement is one. */
function throwsOnly(s) {
  const last = ts.isBlock(s) ? s.statements[s.statements.length - 1] : s
  return !!last && ts.isThrowStatement(last)
}

/** A throw reading `id`, or `expect(<id...>)`, after `pos` in the hook body. */
function finalCheck(body, id, pos) {
  let ok = false
  const v = (n) => {
    if (ok) return
    if (n.pos >= pos) {
      if (ts.isThrowStatement(n) && n.expression && containsId(n.expression, id)) ok = true
      else if (ts.isIfStatement(n) && containsId(n.expression, id) && throwsOnly(n.thenStatement))
        ok = true
      else if (
        ts.isCallExpression(n) &&
        ts.isIdentifier(n.expression) &&
        n.expression.text === 'expect' &&
        n.arguments.some((a) => containsId(a, id))
      )
        ok = true
    }
    if (!ok) ts.forEachChild(n, v)
  }
  v(body)
  return ok
}

/** Names bound by variable declarations (incl. destructuring) in `stmt`, outside nested functions. */
function declaredNames(stmt) {
  const names = new Set()
  const bind = (n) => {
    if (ts.isIdentifier(n)) names.add(n.text)
    else if (ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n))
      for (const el of n.elements) if (ts.isBindingElement(el)) bind(el.name)
  }
  const v = (n) => {
    if (isFn(n)) return
    if (ts.isVariableDeclaration(n)) bind(n.name)
    ts.forEachChild(n, v)
  }
  v(stmt)
  return names
}

/** A push to X in statement i or a later statement reading a name bound by i, whose X is thrown or expected empty later in the hook. */
function accumulates(list, i, body) {
  const declared = declaredNames(list[i])
  const pushes = [...pushTargets(list[i])]
  for (const later of list.slice(i + 1))
    if ([...declared].some((d) => containsId(later, d))) pushes.push(...pushTargets(later))
  return pushes.some((p) => finalCheck(body, p.id, p.end))
}

/** Statement lists directly under compound statements (not functions, not a try's own block). */
function childLists(s) {
  if (ts.isBlock(s)) return [s.statements]
  if (ts.isIfStatement(s)) return [s.thenStatement, s.elseStatement].filter(Boolean).map(asList)
  if (ts.isLabeledStatement(s)) return [asList(s.statement)]
  if (
    ts.isForStatement(s) ||
    ts.isForInStatement(s) ||
    ts.isForOfStatement(s) ||
    ts.isWhileStatement(s) ||
    ts.isDoStatement(s)
  )
    return [asList(s.statement)]
  if (ts.isSwitchStatement(s)) return s.caseBlock.clauses.map((c) => c.statements)
  return null
}
const asList = (s) => (ts.isBlock(s) ? s.statements : [s])

/** Every step in the hook body: { kind, node, list, i }. */
function collectSteps(list, steps = []) {
  list.forEach((s, i) => {
    if (ts.isTryStatement(s)) steps.push({ kind: 'try', node: s, list, i })
    else {
      const kids = childLists(s)
      if (kids) for (const k of kids) collectSteps(k, steps)
      else if (dmlAwait(s)) steps.push({ kind: 'dml', node: s, list, i })
    }
  })
  return steps
}

/** A statement with a throw or expect(...) call outside any try and outside nested functions. */
function canThrow(stmt) {
  let hit = false
  const v = (n) => {
    if (hit || isFn(n) || ts.isTryStatement(n)) return
    if (ts.isThrowStatement(n) || (ts.isCallExpression(n) && calleeName(n) === 'expect')) hit = true
    else if (ts.isAwaitExpression(n) && isCall(strip(n.expression), 'cleanupReferenceData'))
      hit = true
    else ts.forEachChild(n, v)
  }
  v(stmt)
  return hit
}

/** Awaited cleanup-helper statements that follow a statement able to throw, in the same list. */
function helperHits(list, out) {
  list.forEach((s, i) => {
    if (ts.isTryStatement(s)) return
    const kids = childLists(s)
    if (kids) for (const k of kids) helperHits(k, out)
    else if (helperAwait(s) && list.slice(0, i).some(canThrow))
      out.push({ rule: 'B3', node: s, trigger: 'helper' })
  })
}

function ruleB3(sf, rel, out) {
  const fileIsCleanup = /(?:cleanup|teardown)/i.test(rel.split('/').pop())
  const checkBody = (fn, helpers) => {
    if (helpers) helperHits(fn.body.statements, out)
    const steps = collectSteps(fn.body.statements)
    if (steps.length >= 2)
      for (const st of steps) {
        const bad =
          st.kind === 'try' ? tryUnchecked(st.node, fn.body) : !accumulates(st.list, st.i, fn.body)
        if (bad) out.push({ rule: 'B3', node: st.node, trigger: helpers ? 'hook' : 'fn' })
      }
  }
  const visit = (n) => {
    if (isHookCall(n)) {
      const fn = n.arguments.find((a) => isFn(a))
      if (fn?.body && ts.isBlock(fn.body)) checkBody(fn, true)
    } else if (!fileIsCleanup && isFn(n) && n.body && ts.isBlock(n.body)) {
      const nm = fnName(n)
      const isHookFn = n.parent && isHookCall(n.parent) && n.parent.arguments.includes(n)
      if (nm && CLEAN_NAME.test(nm) && !isHookFn) checkBody(n, false)
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
}

// ---------------------------------------------------------------- analysis

const sha16 = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16)

function analyze(rel, text) {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true)
  const raw = []
  ruleB1(sf, rel, raw)
  ruleB2(sf, raw)
  ruleB3(sf, rel, raw)
  const lines = text.split('\n')
  const seen = new Map()
  const found = []
  raw.sort((a, b) => a.node.getStart(sf) - b.node.getStart(sf))
  for (const f of raw) {
    const line = sf.getLineAndCharacterOfPosition(f.node.getStart(sf)).line + 1
    const f2 = {
      rule: f.rule,
      trigger: f.trigger,
      path: rel,
      line,
      text: (lines[line - 1] ?? '').trim(),
    }
    if (f.rule === 'B1') {
      const base = `B1:${rel}@${sha16(f2.text)}`
      const idx = seen.get(base) ?? 0
      seen.set(base, idx + 1)
      f2.key = `${base}#${idx}`
    }
    found.push(f2)
  }
  return found
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 })
}

/** True only when git reports the path is not in the index (exit 1); any other failure is a fault. */
function absentFromIndex(p) {
  try {
    execFileSync('git', ['ls-files', '--error-unmatch', '--', p], { stdio: 'ignore' })
    return false
  } catch (e) {
    return e.status === 1
  }
}

function scan(paths, staged) {
  const all = []
  for (const p of paths) {
    if (!inScope(p) || (!staged && !existsSync(p))) continue
    let text
    if (staged) {
      try {
        text = git(['show', `:${p}`])
      } catch (e) {
        if (absentFromIndex(p)) continue
        console.error(`✖ test-cleanup-guards: cannot read ${p} from the index (${e.message})`)
        process.exit(2)
      }
    } else text = readFileSync(p, 'utf8')
    all.push(...analyze(p, text))
  }
  return all
}

function readBaseline(staged) {
  let raw
  if (staged) {
    try {
      raw = git(['show', `:${BASELINE}`])
    } catch (e) {
      if (absentFromIndex(BASELINE)) return {}
      console.error(`✖ test-cleanup-guards: cannot read ${BASELINE} from the index (${e.message})`)
      process.exit(2)
    }
  } else if (existsSync(BASELINE)) raw = readFileSync(BASELINE, 'utf8')
  else return {}
  try {
    const j = JSON.parse(raw)
    if (j === null || typeof j !== 'object' || Array.isArray(j)) throw new Error('not an object')
    return j
  } catch (e) {
    console.error(`✖ test-cleanup-guards: cannot read ${BASELINE} (${e.message})`)
    process.exit(2)
  }
}

/** Baseline at the merge-base with origin/master: null = unknown or absent (skip), else its rows. */
function mergeBaseBaseline() {
  const fail = (why) => {
    if (process.env.CI) {
      console.error(`✖ test-cleanup-guards: cannot read the merge-base baseline (${why})`)
      process.exit(2)
    }
    return null
  }
  let mb
  let listed
  try {
    let head = 'HEAD'
    try {
      git(['rev-parse', '--verify', 'HEAD'])
    } catch {
      head = 'origin/master' // unborn HEAD: nothing committed past the base
    }
    mb = git(['merge-base', 'origin/master', head]).trim()
    listed = git(['ls-tree', mb, '--', BASELINE])
  } catch (e) {
    return fail(e.message)
  }
  if (!listed.trim()) return null
  try {
    const j = JSON.parse(git(['show', `${mb}:${BASELINE}`]))
    if (j === null || typeof j !== 'object' || Array.isArray(j)) throw new Error('not an object')
    return j
  } catch (e) {
    console.error(`✖ test-cleanup-guards: cannot read ${BASELINE} at the merge-base (${e.message})`)
    process.exit(2)
  }
}

function main() {
  const args = process.argv.slice(2)
  const flags = args.filter((a) => a.startsWith('--'))
  const bad = flags.filter((f) => !FLAGS.has(f))
  if (bad.length || flags.length !== 1) {
    console.error(
      `✖ test-cleanup-guards: usage: --staged <files...> | --all | --update-baseline (got ${args.join(' ') || 'nothing'})`,
    )
    process.exit(2)
  }
  const mode = flags[0]
  try {
    process.chdir(git(['rev-parse', '--show-toplevel']).trim())
  } catch (e) {
    console.error(`✖ test-cleanup-guards: cannot resolve the repo root (${e.message})`)
    process.exit(2)
  }
  let paths
  if (mode === '--staged')
    paths = args.filter((a) => !a.startsWith('--')).map((p) => p.replace(/^\.\//, ''))
  else {
    try {
      paths = git(['ls-files', '-z']).split('\0').filter(Boolean)
    } catch (e) {
      console.error(`✖ test-cleanup-guards: git ls-files failed (${e.message})`)
      process.exit(2)
    }
  }
  const findings = scan(paths, mode === '--staged')

  if (mode === '--update-baseline') {
    const rows = {}
    for (const f of findings) if (f.key) rows[f.key] = f.text.slice(0, 120)
    const out = {
      _: `B1 cleanup DML without .select, grandfathered. SHRINK-ONLY: enforced by .claude/hooks/check-test-cleanup-guards.mjs, whose enforcement path never writes this file. Regenerate with --update-baseline and REVIEW THE DIFF.`,
      ...rows,
    }
    mkdirSync('.claude', { recursive: true })
    writeFileSync(BASELINE, `${JSON.stringify(out, null, 2)}\n`)
    console.error(`[test-cleanup-guards] baseline written: ${Object.keys(rows).length} B1 rows`)
    return 0
  }

  const baseline = readBaseline(mode === '--staged')
  const live = new Set(findings.filter((f) => f.key).map((f) => f.key))
  const fresh = findings.filter((f) => !f.key || baseline[f.key] === undefined)
  const stale =
    mode === '--all' ? Object.keys(baseline).filter((k) => k !== '_' && !live.has(k)) : []
  const base = mode === '--all' ? mergeBaseBaseline() : null
  const grown = base ? Object.keys(baseline).filter((k) => k !== '_' && base[k] === undefined) : []
  if (grown.length)
    console.error(
      `✖ test-cleanup-guards: baseline grew by ${grown.length} row(s) vs the merge-base: ${grown.join(', ')}. The baseline is shrink-only; fix the finding.`,
    )
  for (const f of fresh) console.error(`✖ ${MSG[f.rule](`${f.path}:${f.line}`, f.trigger)}`)
  if (stale.length) {
    console.error(`✖ test-cleanup-guards: ${stale.length} stale baseline row(s) — re-record:`)
    for (const k of stale) console.error(`  ${k}`)
    console.error('      node .claude/hooks/check-test-cleanup-guards.mjs --update-baseline')
  }
  const counts = { B1: 0, B2: 0, B3: 0 }
  for (const f of findings) counts[f.rule]++
  console.error(
    `[test-cleanup-guards] ${mode}: B1 ${counts.B1} (${counts.B1 - fresh.filter((f) => f.rule === 'B1').length} baselined), B2 ${counts.B2}, B3 ${counts.B3}, stale ${stale.length}`,
  )
  return fresh.length || stale.length || grown.length ? 1 : 0
}

process.exit(main())
// Check-id: CHK-TEST-01 — Blocks integration and e2e tests that skip their cleanup rules
