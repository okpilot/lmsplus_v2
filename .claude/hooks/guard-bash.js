#!/usr/bin/env node
/**
 * PreToolUse guard for Bash commands.
 * Blocks dangerous operations before they run.
 *
 * Claude Code delivers the hook payload on STDIN as JSON:
 *   {"tool_input":{"command":"..."}}
 * (There is no $CLAUDE_TOOL_INPUT argv — the previous argv-based version
 * never received a payload and silently allowed everything.)
 * Reference pattern: .claude/hooks/review-gate.js (stdin accumulate + parse on 'end').
 *
 * Commit-gate bypass refusals (#1901): a heuristic for the Bash tool only; an MCP terminal or editor
 * never reaches this hook. The command is split into simple commands (quotes, heredocs, $(...) and
 * backticks handled; wrappers such as sudo, env, timeout, nice, xargs, taskset skipped with their option
 * values); each is refused when it: passes --no-verify (or a prefix >= --no-v) to git; runs git
 * commit with a short flag cluster containing n; assigns any LEFTHOOK* name except LEFTHOOK_VERBOSE
 * and LEFTHOOK_QUIET; sets core.hooksPath (git -c, git config, GIT_CONFIG_*); runs git clean -x/-X
 * or lefthook uninstall (also via the runner forms `lefthookArgs` accepts);
 * runs `supabase ... db ... reset` or `supabase ... migration(s) ... down` with --linked or --db-url (`supabaseRefusal`); names .claude/review-gate.lock
 * (or its directory, or a glob matching it) as the target of a `LOCK_VERBS` command, a `COPY_VERBS`
 * destination naming the lock, `.claude` with a lock-named source, a `mv` source naming the lock or `.claude`, a `mv` destination naming the lock, `find` with `-delete`, or an `-exec`/`-execdir`/`-ok`/`-okdir` running a command outside `FIND_READONLY_EXEC`,
 * or a write redirect. The lock is cleared by
 * .claude/hooks/clear-review-gate-lock.mjs after a push or by a plan-critic dispatch.
 * `git config` naming core.hooksPath is allowed only as an explicit read (--get*, --list, `get`,
 * `list`, or the key alone). An unterminated quote, unbalanced substitution or heredoc with no
 * terminator is refused as an unparseable command; a digit-only `<<` delimiter is a shift, so
 * `x<<n` with a word delimiter and no `n` line is refused.
 * Refuses only the spellings listed above; any other spelling is not covered, e.g. variable
 * indirection (`rm "$L"`), `$'\x..'` escapes, git aliases and GIT_CONFIG_* other than
 * core.hooksPath, `git update-ref` of a remote-tracking ref, `git stash --all`, a lock path fed to
 * `xargs` by a pipe, prefix commands other than the listed wrappers (flock, chrt, doas, ...),
 * writes to `.git/hooks/*` or `lefthook-local.yml`, `include.path`/`includeIf`, a `case` pattern
 * `)` inside `$()`, `${VAR:=...}`/`read` assignments, interpreters (`node -e`), shells fed by
 * `-c --`, stdin or a pipe, brace expansion, long wrapper options and `exec -a`, `git` behind
 * package runners (lefthook behind them is covered, except after a runner option value such as `--filter web`), `cp -a bak/. .claude/` (directory copy over the lock),
 * attached `env -S'...'`/`--split-string=`, `time` options (`-o`, `-f`), git global options outside `GIT_GLOBAL_WITH_ARG` (e.g. `--attr-source`), `--no-verify` when such an option takes a value spelled like a read-only subcommand (`git --attr-source log commit --no-verify`),
 * a glob directory reaching `.claude` through `.` or `..` segments, `NAME+=` assignments (`LEFTHOOK+=0`), `printf -v` or bare `export` of a name starting LEFTHOOK or GIT_CONFIG,
 * `sed -i` or `install` on the lock, a lock reached only through `find -iname`/`-regex` with no `.claude` or lock-name word,
 * a shell with `dotglob` or `GLOBIGNORE` set, `function NAME { ...; }` bodies, `eval --`, a quoted or escaped
 * `NAME=value` after `env`/`sudo`, `trap` command strings, a glob naming the `.claude` directory itself
 * (`rm -rf .claude*`), a `sudo`/`xargs` short cluster ending in a value option (`sudo -iu root`),
 * `git clean -e`/`--exclude` with a `!` pattern re-including the lock,
 * a `.claude` path ending in more than one `/` (`rm -rf .claude//`), `gzip`/`bzip2`/`xz`, `rename`, `zip -m`, `tar --remove-files`, `git diff`/`log`/`show` `--output`/`-o` onto the lock, `find -exec`, `watch`, `script -c` or `parallel` running git, `rsync --delete*`/`--remove-source-files`, `trash-put`, `gio trash`. Refused as unparseable: `$'...'` holding an
 * escaped quote (`\'`) inside `$(...)`. Refused though harmless: `-c` after a script operand (`bash args.sh -c '...'` passes it to the script) when the `-c` string holds a refused command, `git config --get-urlmatch` or
 * `--get-color` on core.hooksPath, a `git commit --trailer` or `--pathspec-from-file` value starting `-n`, a path ending in a `.claude` segment outside the repo (`rm -rf ~/.claude`), `x=$(echo "$(echo "it's")")` (a quote inside nested quoted `$(...)`) and `git clean -nX`.
 * `--no-verify` is not refused after the read-only subcommands named in `GIT_READ_SUBS`.
 * A word is a lock target when it ends `review-gate.lock`, or is or ends in a `.claude` or `.claude/` path segment; a glob word also is
 * when its directory part is or ends in a `.claude` path segment or its last segment is a dot-led glob that can match `.claude`, or when its directory part is
 * empty, `.` or has a non-last `.claude` segment and its name (outside `[...]`) holds a letter and can
 * match `review-gate.lock`. Not covered: `cd .claude && rm -f *`. `$((...))` with adjacent closing parentheses is
 * arithmetic: `<<` is a shift there. A `<<` with a word operand inside standalone `(( ))`,
 * `for ((...))` or `$[ ]` is read as a heredoc: with no terminator line the command is refused;
 * the lines up to a matching terminator are not checked.
 * Hooks-off refusal (#2262): `git commit` and `git push` are refused while `git config --get core.hooksPath`
 * has a value in the payload `cwd` (else the process cwd) or in a `-C <dir>` of the command (repeated `-C` accumulates;
 * a relative one resolves against the payload `cwd`). Every worktree of a repo shares one config. A key that is set (an empty value
 * too) refuses. A failed lookup (timeout, missing directory, exit other than 0 or 1) also refuses; exit 1 (key unset, or no repo) allows.
 * Refused though harmless: `-C "$VAR"` (the guard does not expand it) and a directory that the same command line creates.
 * Not covered: another repo reached by `cd <dir> && git commit`, `--git-dir`, or `GIT_DIR=`.
 * Playwright refusal (#2209): a `playwright test` run (direct, behind a package runner or turbo, an `e2e`,
 * `e2e:*` script or `turbo run <tasks incl. e2e>`, a task written `<pkg>#e2e`) is refused unless it has --list/--help or every positional is one
 * spec file relative to apps/web (`e2e/<name>.spec.ts`, `e2e/redteam/<name>.spec.ts`, optional
 * `:line`). Covered: `playwright test` anywhere in a runner's arguments, runner options before the script
 * (`pnpm -w e2e`), `yarn workspace <name> e2e`, every turbo task before `--`, and a shell string behind a runner
 * (`exec -c`, `--shell-mode`, `--call`, `exec sh -c`) which is parsed as its own command.
 * Not covered: `node .../@playwright/test/cli.js test`, a package script elsewhere that
 * calls playwright, a command in a variable, shell aliases, an unknown option whose value looks like a spec path,
 * an e2e script behind `npx`, `pnpm run "/^e2e/"`, `pnpm recursive run e2e`, `yarn workspaces foreach run e2e`, `npx @playwright/test test`, a shell behind `npx -p <pkg>`, a spec argument whose `.` is read as a regex wildcard by
 * Playwright (dots in place of letters; deliberate obfuscation; check: 320 real spec paths as unanchored gi regexes
 * give 0 cross-matches), a command other than Playwright, lefthook or supabase run through a package runner (`pnpm exec ...`, `npx ...`) is not re-checked: #2214, `corepack pnpm ...`.
 */

const { spawnSync } = require('node:child_process')
const path = require('node:path')

// ---- #1901: shell-style split into simple commands + per-command refusals ----
class ParseError extends Error {}

const MAX_NESTING = 8
const LOCK_NAME = 'review-gate.lock'
const WRAPPERS = new Set([
  '!',
  '{',
  '}',
  'if',
  'then',
  'else',
  'elif',
  'do',
  'while',
  'until',
  'time',
  'command',
  'builtin',
  'exec',
  'sudo',
  'nohup',
  'nice',
  'env',
  'xargs',
  'timeout',
  'stdbuf',
  'ionice',
  'setsid',
  'chronic',
  'taskset',
  'unbuffer',
])
const WRAPPER_VALUE_OPTS = {
  sudo: new Set(['-u', '-g', '-C', '-h', '-p', '-r', '-t', '-U', '-D', '-T', '-R']),
  env: new Set(['-u', '-C', '--unset', '--chdir']),
  xargs: new Set(['-I', '-n', '-L', '-P', '-s', '-d', '-E', '-a']),
  nice: new Set(['-n', '--adjustment']),
  ionice: new Set(['-c', '-n', '-p', '-P', '-u']),
  stdbuf: new Set(['-i', '-o', '-e']),
  timeout: new Set(['-k', '-s', '--kill-after', '--signal']),
}
const PACKAGE_RUNNERS = new Set(['npx', 'pnpx', 'bunx', 'pnpm', 'npm', 'yarn', 'bun'])
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh'])

/** Reads the `<<[-]WORD` delimiter at `i` (on the `<<`); `end` is the index after it. */
function readHeredocDelim(src, i) {
  let k = i + 2
  const strip = src[k] === '-'
  if (strip) k++
  while (' \t'.includes(src[k] ?? 'x')) k++
  let delim = ''
  let quoted = false
  while (k < src.length && !/[\s;&|()<>]/.test(src[k])) {
    const c = src[k]
    if (c === "'" || c === '"') {
      const e = src.indexOf(c, k + 1)
      if (e < 0) throw new ParseError('unterminated quote')
      delim += src.slice(k + 1, e)
      k = e + 1
      quoted = true
    } else if (c === '\\') {
      delim += src[k + 1] ?? ''
      k += 2
      quoted = true
    } else {
      delim += c
      k++
    }
  }
  if (!delim) throw new ParseError('heredoc without delimiter')
  return { delim, strip, quoted, end: k }
}

/** A digit-only `<<` delimiter is an arithmetic left shift, not a heredoc. */
const isShift = (delim) => /^\d+$/.test(delim)

/** Index after the heredoc body starting at `i` (end of input when the terminator line is missing). */
function skipHeredocBody(src, i, h) {
  let k = i
  while (k < src.length) {
    let e = src.indexOf('\n', k)
    if (e < 0) e = src.length
    const line = src.slice(k, e)
    k = Math.min(e + 1, src.length)
    if ((h.strip ? line.replace(/^\t+/, '') : line) === h.delim) return k
  }
  return k
}

/** Index of the `)` closing `$((` at `i` when it is arithmetic (both `)` adjacent), else -1. */
let arithCache = { src: null, map: new Map() }
function arithClose(s, i) {
  if (s[i] !== '$' || s[i + 1] !== '(' || s[i + 2] !== '(') return -1
  if (arithCache.src !== s) arithCache = { src: s, map: new Map() }
  const hit = arithCache.map.get(i)
  if (hit !== undefined) return hit
  const j = matchParen(s, i + 2, true)
  const r = s[j + 1] === ')' ? j + 1 : -1
  arithCache.map.set(i, r)
  return r
}

/** Index of the `)` matching the `(` at `open`; quotes and heredoc bodies are skipped. `arith`: `<<` is a shift. */
function matchParen(s, open, arith = false) {
  let depth = 0
  const heredocs = []
  for (let i = open; i < s.length; i++) {
    const c = s[i]
    const close = c === '$' ? arithClose(s, i) : -1
    if (c === '\\') i++
    else if (c === "'" || c === '"') {
      let j = i + 1
      while (j < s.length && s[j] !== c) j += c === '"' && s[j] === '\\' ? 2 : 1
      if (j >= s.length) throw new ParseError('unterminated quote')
      i = j
    } else if (close >= 0) {
      i = close
    } else if (!arith && c === '#' && (i === open + 1 || /[\s;&|()]/.test(s[i - 1]))) {
      const e = s.indexOf('\n', i)
      i = e < 0 ? s.length : e - 1
    } else if (!arith && c === '<' && s[i + 1] === '<' && s[i + 2] !== '<' && s[i - 1] !== '<') {
      const h = readHeredocDelim(s, i)
      if (!isShift(h.delim)) heredocs.push(h)
      i = h.end - 1
    } else if (c === '\n' && heredocs.length) {
      for (const h of heredocs.splice(0)) i = skipHeredocBody(s, i + 1, h) - 1
    } else if (c === '(') depth++
    else if (c === ')' && --depth === 0) return i
  }
  throw new ParseError('unbalanced parenthesis')
}

/** Index of the backtick closing the one at `open`. */
function matchBacktick(s, open) {
  for (let i = open + 1; i < s.length; i++) {
    if (s[i] === '\\') i++
    else if (s[i] === '`') return i
  }
  throw new ParseError('unterminated backtick')
}

class Parser {
  constructor(src, depth) {
    if (depth > MAX_NESTING) throw new ParseError('nesting too deep')
    this.src = src
    this.depth = depth
    this.i = 0
    this.cmds = []
    this.words = []
    this.redirs = []
    this.tok = null
    this.pending = null
    this.heredocs = []
  }

  open() {
    this.tok ??= { text: '', prefix: '', quoted: false }
    return this.tok
  }

  quote() {
    this.open().quoted = true
  }

  add(s) {
    const t = this.open()
    t.text += s
    if (!t.quoted) t.prefix += s
  }

  flush() {
    const t = this.tok
    this.tok = null
    if (!t) return
    if (this.pending) {
      this.redirs.push({ kind: this.pending, target: t.text })
      this.pending = null
    } else this.words.push({ text: t.text, assign: /^[A-Za-z_][A-Za-z0-9_]*=/.test(t.prefix) })
  }

  endCommand() {
    this.flush()
    this.pending = null
    if (this.words.length || this.redirs.length) {
      this.cmds.push({ words: this.words, redirs: this.redirs })
    }
    this.words = []
    this.redirs = []
  }

  nested(s) {
    this.cmds.push(...new Parser(s, this.depth + 1).parse())
  }

  /** Run every `$(...)` / backtick in `text` as its own command list. */
  substitutions(text) {
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\\') i++
      else if (text[i] === '$' && text[i + 1] === '(') {
        const a = arithClose(text, i)
        if (a >= 0) this.substitutions(text.slice(i + 3, a - 1))
        else {
          const e = matchParen(text, i + 1)
          this.nested(text.slice(i + 2, e))
          i = e
        }
        if (a >= 0) i = a
      } else if (text[i] === '`') {
        const e = matchBacktick(text, i)
        this.nested(text.slice(i + 1, e))
        i = e
      }
    }
  }

  /** `$(...)`, `<(...)`, `>(...)` or a backtick pair at `i`: scan it as its own commands. */
  substitution() {
    const { src, i } = this
    const backtick = src[i] === '`'
    const a = arithClose(src, i)
    let e = a
    if (a < 0) e = backtick ? matchBacktick(src, i) : matchParen(src, i + 1)
    this.quote()
    if (a >= 0) this.substitutions(src.slice(i + 3, a - 1))
    else this.nested(src.slice(i + (backtick ? 1 : 2), e))
    this.add(src.slice(i, e + 1))
    this.i = e + 1
  }

  single() {
    const e = this.src.indexOf("'", this.i + 1)
    if (e < 0) throw new ParseError('unterminated single quote')
    this.quote()
    this.add(this.src.slice(this.i + 1, e))
    this.i = e + 1
  }

  ansiC() {
    this.quote()
    let j = this.i + 2
    while (j < this.src.length && this.src[j] !== "'") j += this.src[j] === '\\' ? 2 : 1
    if (j >= this.src.length) throw new ParseError('unterminated $-quote')
    this.add(this.src.slice(this.i + 2, j))
    this.i = j + 1
  }

  double() {
    const { src } = this
    this.quote()
    this.i++
    while (this.i < src.length && src[this.i] !== '"') {
      const c = src[this.i]
      if (c === '\\') {
        const nx = src[this.i + 1] ?? ''
        if (!'$`"\\\n'.includes(nx)) this.add('\\')
        this.add(nx === '\n' ? '' : nx)
        this.i += 2
      } else if (c === '`' || (c === '$' && src[this.i + 1] === '(')) this.substitution()
      else {
        this.add(c)
        this.i++
      }
    }
    if (this.i >= src.length) throw new ParseError('unterminated double quote')
    this.i++
  }

  /** `<<[-]WORD`: read the delimiter; the body is skipped at the next newline. */
  heredoc() {
    this.flush()
    const { end, ...h } = readHeredocDelim(this.src, this.i)
    this.i = end
    if (!isShift(h.delim)) this.heredocs.push(h)
  }

  skipHeredocBodies() {
    const { src } = this
    for (const h of this.heredocs) {
      let body = ''
      let closed = false
      while (this.i < src.length) {
        let e = src.indexOf('\n', this.i)
        if (e < 0) e = src.length
        const line = src.slice(this.i, e)
        this.i = Math.min(e + 1, src.length)
        if ((h.strip ? line.replace(/^\t+/, '') : line) === h.delim) {
          closed = true
          break
        }
        body += `${line}\n`
      }
      if (!closed) throw new ParseError('heredoc without terminator')
      if (!h.quoted) this.substitutions(body)
    }
    this.heredocs = []
  }

  redirect(ch) {
    const t = this.tok
    if (t && !t.quoted && /^\d+$/.test(t.text)) this.tok = null
    else this.flush()
    const { src } = this
    this.i++
    if (ch === '<') {
      if ('<&>'.includes(src[this.i] ?? 'x')) this.i++
      this.pending = 'in'
      return
    }
    if ('>|&'.includes(src[this.i] ?? 'x')) this.i++
    this.pending = 'out'
  }

  operator(ch) {
    this.endCommand()
    this.i++
    if ((ch === '&' || ch === '|') && (this.src[this.i] === ch || this.src[this.i] === '&'))
      this.i++
    if (ch === '\n') this.skipHeredocBodies()
  }

  skipComment() {
    const e = this.src.indexOf('\n', this.i)
    this.i = e < 0 ? this.src.length : e
  }

  step(ch) {
    const { src } = this
    const nx = src[this.i + 1]
    if (ch === '\\' && nx === '\n') this.i += 2
    else if (ch === '\\') {
      this.quote()
      this.add(nx ?? '')
      this.i += 2
    } else if (ch === "'") this.single()
    else if (ch === '"') this.double()
    else if (ch === '$' && nx === "'") this.ansiC()
    else if (ch === '`' || (ch === '$' && nx === '(')) this.substitution()
    else if ((ch === '<' || ch === '>') && nx === '(') this.substitution()
    else if (ch === '<' && nx === '<' && src[this.i + 2] !== '<') this.heredoc()
    else if (ch === '<' || ch === '>') this.redirect(ch)
    else if (ch === '&' && nx === '>') {
      this.flush()
      this.i += src[this.i + 2] === '>' ? 3 : 2
      this.pending = 'out'
    } else if (';&|()\n'.includes(ch)) this.operator(ch)
    else if (' \t\r'.includes(ch)) {
      this.flush()
      this.i++
    } else if (ch === '#' && !this.tok) this.skipComment()
    else {
      this.add(ch)
      this.i++
    }
  }

  parse() {
    while (this.i < this.src.length) this.step(this.src[this.i])
    if (this.heredocs.length) throw new ParseError('heredoc without body')
    this.endCommand()
    return this.cmds
  }
}

const base = (p) => p.slice(p.lastIndexOf('/') + 1)
/** Command name with a trailing `@<version>` removed (`lefthook@1`); a scoped name keeps its leading `@`. */
const cmdName = (a) => base(a).replace(/(?<=.)@[^@]*$/, '')

/** Drops taskset's options and mask; `-p` (pid mode) leaves no command. */
function skipTaskset(w) {
  let cpuList = false
  let pid = false
  while (w[0]?.text.startsWith('-')) {
    const opt = w.shift().text
    if (/^-[A-Za-z]*p/.test(opt) || opt === '--pid') pid = true
    if (opt === '--cpu-list' || /^-[A-Za-z]*c$/.test(opt)) {
      cpuList = true
      w.shift()
    } else if (opt.startsWith('--cpu-list=') || /^-[A-Za-z]*c/.test(opt)) cpuList = true
  }
  if (pid) w.length = 0
  else if (!cpuList) w.shift()
}

/** Drops `name`'s options (and their values) from the front of `w`. */
function skipWrapperOptions(name, w) {
  if (name === 'taskset') return skipTaskset(w)
  const valued = WRAPPER_VALUE_OPTS[name]
  while (w[0]?.text.startsWith('-')) {
    const opt = w.shift().text
    if (valued?.has(opt)) w.shift()
    else if (name === 'env' && (opt === '-S' || opt === '--split-string') && w[0]) {
      const split = w
        .shift()
        .text.split(/\s+/)
        .filter(Boolean)
        .map((text) => ({ text, assign: /^[A-Za-z_][A-Za-z0-9_]*=/.test(text) }))
      w.unshift(...split)
    }
  }
  if (name === 'timeout') w.shift()
}

/** Leading `NAME=value` words and the argv behind them, wrappers (env, sudo, then, ...) stripped. */
function simple(cmd) {
  const assigns = []
  const w = [...cmd.words]
  for (;;) {
    while (w[0]?.assign) assigns.push(w.shift().text)
    if (!w[0] || !WRAPPERS.has(base(w[0].text))) break
    skipWrapperOptions(base(w.shift().text), w)
  }
  return { assigns, argv: w.map((x) => x.text), redirs: cmd.redirs }
}

/** Simple commands of `src`, including those inside eval / `sh -c` strings. */
function simpleCommands(src, depth = 0) {
  const out = []
  for (const raw of new Parser(src, depth).parse()) {
    const cmd = simple(raw)
    out.push(cmd)
    const name = base(cmd.argv[0] ?? '')
    const rest = cmd.argv.slice(1)
    let inner = null
    if (name === 'eval') inner = rest.join(' ')
    else if (SHELLS.has(name)) {
      const c = rest.findIndex((a) => /^-[A-Za-z]*c[A-Za-z]*$/.test(a))
      if (c >= 0 && rest[c + 1] !== undefined) inner = rest[c + 1]
    } else if (PACKAGE_RUNNERS.has(name)) inner = runnerShellString(name, rest)
    if (inner !== null) out.push(...simpleCommands(inner, depth + 1))
  }
  return out
}

const HOOKSPATH = /core\.hookspath/i
const LOCK_VERBS = new Set(['rm', 'unlink', 'truncate', 'shred', 'tee', 'dd'])
/** Git subcommands that only read; `--no-verify` after one is a search or log argument. */
const GIT_READ_SUBS = new Set([
  'grep',
  'log',
  'show',
  'diff',
  'shortlog',
  'blame',
  'rev-list',
  'reflog',
])
const COPY_VERBS = new Set(['cp', 'ln'])
const GIT_GLOBAL_WITH_ARG = new Set([
  '-C',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--exec-path',
])
const COMMIT_VALUE_LONG = new Set([
  '--message',
  '--file',
  '--author',
  '--date',
  '--template',
  '--reuse-message',
  '--reedit-message',
  '--fixup',
  '--squash',
  '--cleanup',
])
const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir'])
const FIND_READONLY_EXEC = new Set([
  'grep',
  'egrep',
  'fgrep',
  'rg',
  'cat',
  'head',
  'tail',
  'wc',
  'ls',
  'stat',
  'file',
  'diff',
  'md5sum',
  'sha256sum',
  'basename',
  'dirname',
  'echo',
  'printf',
  'test',
])
const ENV_BUILTINS = new Set(['export', 'env', 'declare', 'typeset', 'readonly', 'local'])
const LEFTHOOK_HARMLESS = new Set(['LEFTHOOK_VERBOSE', 'LEFTHOOK_QUIET'])
const LOCK_REASON =
  'Refusing to delete, move or truncate the review-gate lock (use clear-review-gate-lock.mjs)'

function globMatches(pattern, target) {
  let re = ''
  for (let k = 0; k < pattern.length; k++) {
    const c = pattern[k]
    const close = pattern.indexOf(']', k + 1)
    if (c === '*') {
      if (pattern[k - 1] !== '*') re += '.*'
    } else if (c === '?') re += '.'
    else if (c === '[' && close > 0) {
      re += pattern.slice(k, close + 1).replace(/^\[!/, '[^')
      k = close
    } else re += c.replace(/[.+^${}()|\\\][]/g, '\\$&')
  }
  try {
    return new RegExp(`^${re}$`).test(target)
  } catch {
    return false
  }
}

/** True when a glob directory's last segment is `.claude` or a dot-led glob that can match it. */
function isClaudeDirCandidate(dir) {
  const segment = dir.split('/').filter(Boolean).at(-1) ?? ''
  if (segment === '.claude') return true
  return /[*?[]/.test(segment) && segment.startsWith('.') && globMatches(segment, '.claude')
}

/** True when `raw` names the review-gate lock, its directory, or a glob matching the lock. */
function isLockTarget(raw) {
  const p = raw.replace(/^of=/, '')
  if (p.endsWith(LOCK_NAME) || /(^|\/)\.claude\/?$/.test(p)) return true
  if (!/[*?[]/.test(p)) return false
  const slash = p.lastIndexOf('/')
  const dir = slash < 0 ? '' : p.slice(0, slash)
  const name = p.slice(slash + 1)
  if (!globMatches(name, LOCK_NAME)) return false
  if (dir && dir !== '.' && !isClaudeDirCandidate(dir) && !/(^|\/)\.claude(\/|$)/.test(dir))
    return false
  return (
    /(^|\/)\.claude$/.test(dir) ||
    isClaudeDirCandidate(dir) ||
    /[a-z]/i.test(name.replace(/\[[^\]]*\]/g, ''))
  )
}

const isNoVerify = (a) => {
  const flag = a.split('=')[0]
  return flag.length >= 6 && '--no-verify'.startsWith(flag)
}

/** True when `git commit` arguments carry a short flag cluster containing `n`. */
function commitSkipsHooks(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--') return false
    if (COMMIT_VALUE_LONG.has(a)) i++
    else if (/^-[a-zA-Z]/.test(a)) {
      for (let k = 1; k < a.length; k++) {
        if (a[k] === 'n') return true
        if (!'mFCctuS'.includes(a[k])) continue
        if (k === a.length - 1 && 'mFCct'.includes(a[k])) i++
        break
      }
    }
  }
  return false
}

const HOOKSPATH_REASON = 'Refusing core.hooksPath override (bypasses the commit gate)'

const CONFIG_VALUE_OPTS = new Set(['-f', '--file', '--blob', '--type', '--default', '--comment'])
const CONFIG_READ_FLAGS = new Set(['--get', '--get-all', '--get-regexp', '--list', '-l'])

/** True when `git config <rest>` names core.hooksPath in anything but an explicit read. */
function configWritesHooksPath(rest) {
  if (!rest.some((a) => HOOKSPATH.test(a))) return false
  const pos = []
  let read = false
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]
    if (CONFIG_VALUE_OPTS.has(a)) i++
    else if (CONFIG_READ_FLAGS.has(a)) read = true
    else if (a.startsWith('-')) {
      if (/^--(add|replace-all|unset|unset-all|edit)$|^-e$/.test(a)) return true
    } else pos.push(a)
  }
  if (read || pos[0] === 'get' || pos[0] === 'list') return false
  return pos.length !== 1
}

/** `git config --get core.hooksPath` in `dir`: the value, null when the key is unset, false when the lookup failed. */
function hooksPathValue(dir) {
  const r = spawnSync('git', ['config', '--get', 'core.hooksPath'], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 5000,
  })
  if (r.status === 1) return null
  return r.status === 0 ? r.stdout.trim() : false
}

function gitRefusal(args, cwd) {
  let i = 0
  const dirs = [cwd]
  while (i < args.length && args[i].startsWith('-')) {
    const a = args[i]
    if (a === '-C') dirs.push(path.resolve(dirs.at(-1), args[i + 1] ?? '.'))
    if (a === '-c' || a === '--config-env') {
      if (HOOKSPATH.test(args[i + 1] ?? '')) return HOOKSPATH_REASON
      i += 2
    } else if (HOOKSPATH.test(a)) return HOOKSPATH_REASON
    else i += GIT_GLOBAL_WITH_ARG.has(a) ? 2 : 1
  }
  const sub = args[i]
  const rest = args.slice(i + 1)
  if (!GIT_READ_SUBS.has(sub) && args.some(isNoVerify)) {
    return sub === 'push'
      ? 'Refusing --no-verify (skips the pre-push gate)'
      : 'Refusing --no-verify (skips the commit gate)'
  }
  if (sub === 'config' && configWritesHooksPath(rest)) return HOOKSPATH_REASON
  if (sub === 'commit' && commitSkipsHooks(rest)) {
    return 'Refusing git commit -n (skips the commit gate)'
  }
  if (sub === 'clean' && rest.some((a) => /^-[a-zA-Z]*[xX]/.test(a))) {
    return 'Refusing git clean -x/-X (deletes ignored files such as the review-gate lock)'
  }
  if (sub === 'commit' || sub === 'push') {
    for (const dir of dirs) {
      const value = hooksPathValue(dir)
      if (value === false) {
        return `Refusing git ${sub}: could not read core.hooksPath in ${dir}, so it is not known if the git hooks are on. Use an existing directory with its literal path, or try again.`
      }
      if (value !== null) {
        return `Refusing git ${sub}: core.hooksPath is set to ${value}, so the git hooks are off. Repair in the main checkout: lefthook install --reset-hooks-path (a global value: remove it from the global git config).`
      }
    }
  }
  return null
}

function assignRefusal(text) {
  const eq = text.indexOf('=')
  if (eq <= 0) return null
  const name = text.slice(0, eq)
  if (name.startsWith('LEFTHOOK') && !LEFTHOOK_HARMLESS.has(name)) {
    return `Refusing ${name} assignment (skips or redirects the commit gate)`
  }
  if (name.startsWith('GIT_CONFIG') && HOOKSPATH.test(text.slice(eq))) return HOOKSPATH_REASON
  return null
}

/** True when the basename of `p` is the lock name or a glob matching it. */
function namesLock(p) {
  const n = p.slice(p.lastIndexOf('/') + 1)
  if (n === LOCK_NAME) return true
  return /[*?[]/.test(n) && globMatches(n, LOCK_NAME) && /[a-z]/i.test(n.replace(/\[[^\]]*\]/g, ''))
}

const isClaudeDir = (p) => /(^|\/)\.claude\/?$/.test(p)

/** Destination and sources of a cp / ln command line (options skipped; `-t DIR` is the destination). */
function copyOperands(args) {
  const pos = []
  let target = null
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--') {
      pos.push(...args.slice(i + 1))
      break
    }
    if (a.startsWith('--')) {
      const [flag, val] = a.split(/=(.*)/s)
      if (flag === '--target-directory') target = val ?? args[++i] ?? ''
      else if (flag === '--suffix' && val === undefined) i++
    } else if (a.length > 1 && a.startsWith('-')) {
      for (let k = 1; k < a.length; k++) {
        if (a[k] !== 't' && a[k] !== 'S') continue
        const val = a.slice(k + 1) || (args[++i] ?? '')
        if (a[k] === 't') target = val
        break
      }
    } else pos.push(a)
  }
  if (target !== null) return { dest: target, sources: pos }
  return { dest: pos.at(-1) ?? '', sources: pos.slice(0, -1) }
}

function copyOverwritesLock(args) {
  const { dest, sources } = copyOperands(args)
  return namesLock(dest) || (isClaudeDir(dest) && sources.some(namesLock))
}

/** True when a `find` naming the lock has -delete or an exec action running a command outside FIND_READONLY_EXEC. */
function findRefusal(args) {
  if (!args.some(isLockTarget)) return false
  if (args.includes('-delete')) return true
  return args.some((a, i) => FIND_EXEC.has(a) && !FIND_READONLY_EXEC.has(base(args[i + 1] ?? '')))
}

/** True when `mv args` moves the lock or the `.claude` directory away, or writes onto the lock. */
function mvRefusal(args) {
  return copyOperands(args).sources.some(isLockTarget) || copyOverwritesLock(args)
}

function lockRefusal(name, cmd) {
  const args = cmd.argv.slice(1)
  if (LOCK_VERBS.has(name) && args.some(isLockTarget)) return LOCK_REASON
  if (name === 'mv' && mvRefusal(args)) return LOCK_REASON
  if (COPY_VERBS.has(name) && copyOverwritesLock(args)) return LOCK_REASON
  if (name === 'find' && findRefusal(args)) return LOCK_REASON
  if (cmd.redirs.some((r) => r.kind === 'out' && isLockTarget(r.target))) return LOCK_REASON
  return null
}

/** Arguments lefthook receives from `name args` (direct, or via npx / pnpm exec / pnpm dlx ...), else []. */
function lefthookArgs(name, args) {
  if (name === 'lefthook') return args
  if (!PACKAGE_RUNNERS.has(name)) return []
  const i = args.findIndex((a) => cmdName(a) === 'lefthook')
  const head = args.slice(0, i)
  return i >= 0 && head.every((a) => a.startsWith('-') || ['exec', 'dlx', 'x', 'run'].includes(a))
    ? args.slice(i + 1)
    : []
}

/** Refusal for `supabase db reset` or `migration down` against a database that is not local, else null. */
function supabaseRefusal(name, args) {
  let words = name === 'supabase' ? args : null
  if (!words && PACKAGE_RUNNERS.has(name)) {
    const i = args.findIndex((a) => cmdName(a) === 'supabase')
    if (i >= 0) words = args.slice(i + 1)
  }
  if (!words) return null
  const has = (group, verb) => {
    const i = words.findIndex((w) => group.includes(w))
    return i >= 0 && words.indexOf(verb, i + 1) >= 0
  }
  const wipes = has(['db'], 'reset') || has(['migration', 'migrations'], 'down')
  const remote = words.some((a) => /^--(linked|db-url)(=|$)/.test(a))
  return wipes && remote
    ? 'Refusing supabase db reset or migration down with --linked or --db-url: it wipes a database that is not local'
    : null
}

// ---- #2209: refuse a Playwright run that names no spec file ----
const E2E_SCRIPT = /^e2e(:[\w-]+)?$/
const SPEC_ARG = /^e2e\/(redteam\/)?[A-Za-z0-9_.-]+\.spec\.ts(:\d+){0,2}$/
const PW_VALUE_OPTS = new Set([
  '--project',
  '-c',
  '--config',
  '-g',
  '--grep',
  '-G',
  '--grep-invert',
  '--shard',
  '-j',
  '--workers',
  '--reporter',
  '--retries',
  '--timeout',
  '--global-timeout',
  '--repeat-each',
  '--max-failures',
  '--output',
  '--tsconfig',
  '--last-failed-file',
  '--trace',
  '--test-list',
  '--test-list-invert',
  '--browser',
  '--add-reporter',
  '--run-agents',
  '--ui-host',
  '--ui-port',
  '--update-source-method',
])
const PW_OPTIONAL_VALUE_OPTS = new Set([
  '--shuffle',
  '-u',
  '--update-snapshots',
  '--only-changed',
  '--debug',
])
const RUNNER_SUBS = new Set(['exec', 'dlx', 'x'])
const NPX_LIKE = new Set(['npx', 'pnpx', 'bunx'])
const PLAYWRIGHT_REASON =
  'Refusing a Playwright run that names no spec file: run only new, changed or failing specs by path (e2e/<name>.spec.ts); options with an optional value need the `=` form (`--update-snapshots=all`); the full suites run on GitHub CI (E2E Tests (Playwright), Red Team Specs)'

/** Shell string a package runner executes (`-c`, `--shell-mode`, `--call` before the command word, or `exec sh -c`), else null. */
function runnerShellString(name, rest) {
  let seenSub = NPX_LIKE.has(name)
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]
    if (a === '-c' || a === '--shell-mode' || a === '--call') return rest[i + 1] ?? null
    if (a.startsWith('--call=')) return a.slice('--call='.length)
    if (a.startsWith('-')) continue
    if (!seenSub) {
      seenSub = RUNNER_SUBS.has(a)
      continue
    }
    if (!SHELLS.has(base(a))) return null
    const c = rest.findIndex((x, j) => j > i && /^-[A-Za-z]*c[A-Za-z]*$/.test(x))
    return c >= 0 ? (rest[c + 1] ?? null) : null
  }
  return null
}

/** Arguments of the e2e script named before the command word of a runner's `args`, else null. */
function e2eScriptArgs(args) {
  let afterOption = false
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a.startsWith('-')) {
      afterOption = true
      continue
    }
    if (E2E_SCRIPT.test(a)) return args.slice(i + 1)
    const wasValue = afterOption
    afterOption = false
    if (a === 'workspace') i++
    else if (!wasValue && a !== 'run' && a !== 'run-script') return null
  }
  return null
}

/** Arguments Playwright receives from `name args` (direct, or via a package runner script or turbo), else null. */
function playwrightTestArgs(name, args) {
  if (name === 'playwright') return args[0] === 'test' ? args.slice(1) : null
  const isTurbo = name === 'turbo'
  if (!isTurbo && !PACKAGE_RUNNERS.has(name)) return null
  const p = args.findIndex((a, i) => cmdName(a) === 'playwright' && args[i + 1] === 'test')
  if (p >= 0) return args.slice(p + 2)
  const t = isTurbo ? 0 : args.findIndex((a) => cmdName(a) === 'turbo') + 1 || -1
  if (t >= 0) {
    const d = args.indexOf('--', t)
    const tasks = args.slice(t, d < 0 ? undefined : d).filter((a) => !a.startsWith('-'))
    if (tasks.some((a) => E2E_SCRIPT.test(a.replace(/^[^#]*#/, ''))))
      return d >= 0 ? args.slice(d + 1) : []
    if (isTurbo) return null
  }
  return NPX_LIKE.has(name) ? null : e2eScriptArgs(args)
}

/** True when `pwArgs` name only spec files (or ask for --list / --help). */
function namesOnlySpecs(pwArgs) {
  const pos = []
  for (let i = 0; i < pwArgs.length; i++) {
    const a = pwArgs[i]
    if (a === '--') {
      pos.push(...pwArgs.slice(i + 1))
      break
    }
    if (a === '--list' || a === '--help' || a === '-h') return true
    if (a.startsWith('-')) {
      if (PW_VALUE_OPTS.has(a)) i++
      else if (
        PW_OPTIONAL_VALUE_OPTS.has(a) &&
        pwArgs[i + 1] !== undefined &&
        !pwArgs[i + 1].startsWith('-')
      )
        i++
    } else pos.push(a)
  }
  return pos.length > 0 && pos.every((a) => SPEC_ARG.test(a))
}

function playwrightRefusal(name, args) {
  const pw = playwrightTestArgs(name, args)
  return pw !== null && !namesOnlySpecs(pw) ? PLAYWRIGHT_REASON : null
}

/** Reason to refuse `cmd`, or null. */
function simpleRefusal(cmd, cwd) {
  const name = base(cmd.argv[0] ?? '')
  const assigned = ENV_BUILTINS.has(name) ? [...cmd.assigns, ...cmd.argv.slice(1)] : cmd.assigns
  for (const a of assigned) {
    const r = assignRefusal(a)
    if (r) return r
  }
  if (name === 'git') {
    const r = gitRefusal(cmd.argv.slice(1), cwd)
    if (r) return r
  }
  if (lefthookArgs(name, cmd.argv.slice(1)).includes('uninstall')) {
    return 'Refusing lefthook uninstall'
  }
  const sb = supabaseRefusal(cmdName(cmd.argv[0] ?? ''), cmd.argv.slice(1))
  if (sb) return sb
  const pr = playwrightRefusal(name, cmd.argv.slice(1))
  if (pr) return pr
  return lockRefusal(name, cmd)
}

/** First refusal reason for `command`, or null. Throws ParseError on an unparseable command. */
function commandRefusal(command, cwd) {
  for (const cmd of simpleCommands(command)) {
    const r = simpleRefusal(cmd, cwd)
    if (r) return r
  }
  return null
}

const BLOCKED_PATTERNS = [
  // Destructive filesystem
  { pattern: /rm\s+-rf?\s+\//, reason: 'Refusing rm -rf on root path' },
  { pattern: /rm\s+-rf\s+\*/, reason: 'Refusing rm -rf *' },
  // Secrets exposure
  { pattern: /cat\s+\.env(?!\.example)/, reason: 'Refusing to cat .env files (use Read tool)' },
  // Force push to protected branches
  {
    pattern: /git\s+push.*--force.*(?:main|master)/,
    reason: 'Refusing force push to main/master',
  },
  { pattern: /git\s+push\s+-f.*(?:main|master)/, reason: 'Refusing force push to main/master' },
  // Hard reset
  {
    pattern: /git\s+reset\s+--hard\s+HEAD~/,
    reason: 'Refusing git reset --hard HEAD~ (destructive)',
  },
  // Drop database
  { pattern: /DROP\s+DATABASE/i, reason: 'Refusing DROP DATABASE' },
  { pattern: /DROP\s+SCHEMA\s+public/i, reason: 'Refusing DROP SCHEMA public' },
]

/** Parses the hook payload; returns { command, cwd } or { error: { message, code } }. */
function parsePayload(raw) {
  let toolInput
  try {
    toolInput = JSON.parse(raw)
  } catch {
    // Fail-open-but-loud ONLY for malformed payloads — we can't match what we can't parse.
    return {
      error: { message: '[guard-bash] unparseable hook payload — allowing command\n', code: 0 },
    }
  }
  // Claude Code wraps tool params under tool_input; fall back to flat shape for compatibility
  const rawCommand = toolInput?.tool_input?.command ?? toolInput?.command
  const cwd = typeof toolInput?.cwd === 'string' && toolInput.cwd ? toolInput.cwd : process.cwd()
  // Benign: no command present — preserve the previous allow behavior.
  if (rawCommand === undefined || rawCommand === null) return { command: '', cwd }
  if (typeof rawCommand === 'string') return { command: rawCommand, cwd }
  // RegExp.test coerces non-strings (arrays/objects/numbers), so a non-string
  // command payload could bypass the denylist via coercion — block it.
  return {
    error: {
      message: 'BLOCKED: non-string command payload — refusing to pattern-match a coerced value\n',
      code: 2,
    },
  }
}

/** The stderr text for a refused or unparseable command, or null when it is allowed. */
function refusalMessage(command, cwd) {
  try {
    const refusal = commandRefusal(command, cwd)
    return refusal ? `BLOCKED: ${refusal}\nCommand was: ${command}\n` : null
  } catch (err) {
    return `BLOCKED: unparseable command (${err.message}) — refusing to pattern-match it\nCommand was: ${command}\n`
  }
}

let input = ''
let oversizedPayload = false
process.stdin.setEncoding('utf8')
// A stream error would otherwise exit 1 (undocumented for PreToolUse hooks) with no
// stderr signal — make the fail-open explicit and observable instead.
process.stdin.on('error', (err) => {
  process.stderr.write(`[guard-bash] stdin error — allowing command: ${err.message}\n`, () =>
    process.exit(0),
  )
})
process.stdin.on('data', (chunk) => {
  input += chunk
  // Fail CLOSED on a payload over 1MB: refuse to pattern-match a truncated one.
  if (input.length > 1_000_000 && !oversizedPayload) {
    // The flag keeps the 'end' handler from processing the payload while the
    // async stderr flush completes — the blocking exit must not be overridden.
    oversizedPayload = true
    process.stdin.destroy() // stop further data events immediately
    process.stderr.write(
      'BLOCKED: command payload exceeds 1MB — refusing to pattern-match a truncated payload\n',
      () => process.exit(2),
    )
  }
})
process.stdin.on('end', () => {
  if (oversizedPayload) return
  const parsed = parsePayload(input)
  if (parsed.error) {
    process.stderr.write(parsed.error.message, () => process.exit(parsed.error.code))
    return
  }
  const { command, cwd } = parsed
  const blocked = BLOCKED_PATTERNS.find(({ pattern }) => pattern.test(command))
  if (blocked) {
    // Output to stderr — Claude Code reads this as the block reason
    process.stderr.write(`BLOCKED: ${blocked.reason}\nCommand was: ${command}\n`, () =>
      process.exit(2),
    ) // Exit code 2 = block the tool call
    return
  }
  const message = refusalMessage(command, cwd)
  if (message) {
    process.stderr.write(message, () => process.exit(2))
    return
  }

  process.exit(0) // Allow
})
// Check-id: CHK-GATE-01 — Blocks Bash commands the repo forbids
