#!/usr/bin/env bash
# Pre-push hook: runs the security-auditor agent on the WHOLE branch (merge-base with origin/master) of every ref being pushed.
# BLOCKING — exits non-zero if CRITICAL or HIGH findings are found.

set -euo pipefail

# Testable verdict parser: `bash run-security-auditor.sh --parse-verdict < transcript`
# Exit 1 (blocked) if any line starts with BLOCKED; exit 0 only if an APPROVED
# token stands alone on a line; otherwise exit 1 (fail closed).
parse_verdict() {
  local transcript="$1"
  if grep -qE '^[[:space:]]*BLOCKED' <<<"$transcript"; then
    echo "[security-auditor] BLOCKED verdict found. Push blocked."
    return 1
  fi
  if grep -qE '^[[:space:]]*APPROVED[[:space:]]*$' <<<"$transcript"; then
    return 0
  fi
  echo "[security-auditor] No deterministic APPROVED verdict found. Failing closed — push blocked."
  return 1
}

# FAIL CLOSED: the diagnostic scan found nothing, but the LLM audit never ran.
fail_closed_no_llm_output() {
  echo "[security-auditor] LLM security audit could not run — push blocked. Fix the Claude CLI (auth/network/timeout) and retry. Do not use --no-verify."
  exit 1
}

if [ "${1:-}" = "--parse-verdict" ]; then
  INPUT=$(cat)
  if parse_verdict "$INPUT"; then
    echo "[security-auditor] Push approved."
    exit 0
  fi
  exit 1
fi

REPO_ROOT="$(git rev-parse --show-toplevel)"

scope_fail() {
  echo "[security-auditor] $1, so the" >&2
  echo "  push scope cannot be established. Run 'git fetch origin' (the hook never fetches). BLOCKING." >&2
  exit 1
}

# secret_lines MAX [awk operands]: key-like added lines as "+++ b/<path>" + line, high-confidence first.
# hist=1: mode=net files only load keys; mode=hist files list hits not already seen.
secret_lines() {
  local max="$1"
  shift
  awk -v max="$max" '
FNR==1{path="?";inh=0}
/^di[f]f --[a-z]+ /{path="?";inh=0;next}
!inh && /^\+\+\+ /{
  p=$0
  if (p ~ /^\+\+\+ "b\//) { sub(/^\+\+\+ "b\//,"",p); sub(/"$/,"",p) }
  else if (p ~ /^\+\+\+ b\//) { sub(/^\+\+\+ b\//,"",p) }
  else p="?"
  path=p; next }
/^@@+ /{inh=1; ats=length($1); pre=""; for(k=1;k<ats;k++) pre=pre "+"; next}
inh && substr($0,1,ats-1)==pre{
  l="+" substr($0,ats); hi=0; ge=0; ms=0
  if (match(l,/eyJ[A-Za-z0-9_-]{8}[A-Za-z0-9_-]*\.[A-Za-z0-9_-]{8}/)) { hi=1; lo(RSTART) }
  if (match(l,/(sk_live_|rk_live_|sk_test_|sb_secret_|whsec_)/)) { hi=1; lo(RSTART) }
  if (match(l,/AKIA[0-9A-Z]{16}/)) { hi=1; lo(RSTART) }
  if (match(l,/gh[pousr]_[A-Za-z0-9]{20}/)) { hi=1; lo(RSTART) }
  if (match(l,/xox[abp]-/)) { hi=1; lo(RSTART) }
  if (match(l,/-----BEGIN [A-Z ]*PRIVATE KEY/)) { hi=1; lo(RSTART) }
  if (match(l,/sbp_[a-f0-9]{40}/)) { hi=1; lo(RSTART) }
  if (!hi) { t=tolower(l); if (match(t,/(password|passwd|secret|token|api[_-]?key|private[_-]?key)[a-z0-9_]*["\047]?[[:space:]]*[:=][[:space:]]*["\047][^"\047]{8}[^"\047]*["\047]/)) { ge=1; lo(RSTART) } }
  if (hi||ge) {
    key="+++ b/" path "\n" l
    s="+++ b/" path "\n" win(l,ms)
    if (mode=="hist") { if (!(key in SEEN)) { SEEN[key]=1; if (hi) H[++nh]=s; else G[++ng]=s } }
    else if (hist) SEEN[key]=1
    else { if (hi) H[++nh]=s; else G[++ng]=s }
  }
}
function lo(a){ if (!ms || a<ms) ms=a }
function win(l,m,  n,b){ n=length(l); if (n<=200) return l; if (m<=160) return substr(l,1,200) "…"; b=m-40; return "+…" substr(l,b,200) (b+199<n ? "…" : "") }
function emit(s){ if (n<max) {print s; n++} else more++ }
END{ for(i=1;i<=nh;i++)emit(H[i]); for(i=1;i<=ng;i++)emit(G[i])
  if(more>0) print "... (" more " more)" }
' "$@"
}

if [ -t 0 ]; then
  echo "[security-auditor] must be run by git pre-push (ref lines on stdin). BLOCKING." >&2
  exit 1
fi

PUSH_LINES=$(cat)

if [ -z "${PUSH_LINES//[[:space:]]/}" ]; then
  echo "[security-auditor] no refs to push. Skipping."
  exit 0
fi

git rev-parse --verify -q 'origin/master^{commit}' >/dev/null 2>&1 || scope_fail "'origin/master' does not resolve"

# The pushed branch's .gitattributes (-diff, binary) must not hide diff lines: read attributes from the empty tree.
GIT_ATTR_SOURCE=$(git hash-object -t tree /dev/null)
export GIT_ATTR_SOURCE
git --attr-source="$GIT_ATTR_SOURCE" rev-parse --git-dir >/dev/null 2>&1 || {
  echo "[security-auditor] git >= 2.41 is required (--attr-source); this git ignores GIT_ATTR_SOURCE. BLOCKING." >&2
  exit 1
}

DIFF_FLAGS=(--no-textconv --no-ext-diff --no-color --src-prefix=a/ --dst-prefix=b/)

# Each distinct non-delete pushed sha: audit the WHOLE branch (origin/master...sha).
ZERO_RE='^0+$'
SHA_RE='^([0-9a-fA-F]{40}|[0-9a-fA-F]{64})$'
RANGES=()
RANGE_REFS=()
SEEN=" "
ANY_DIFF=0
DIFF_FULL=""
HIST_FILE=$(mktemp)
ENV_FILE=$(mktemp)
trap 'rm -f "${HIST_FILE:-}" "${ENV_FILE:-}" "${NET_FILE:-}" "${TMPFILE:-}" "${NAMES_FILE:-}"' EXIT
while IFS= read -r line; do
  [ -z "${line//[[:space:]]/}" ] && continue
  read -r lref lsha rref rsha extra <<<"$line"
  if [ -z "${rsha:-}" ] || [ -n "${extra:-}" ] || ! [[ "$lsha" =~ $SHA_RE ]] || ! [[ "$rsha" =~ $SHA_RE ]]; then
    echo "[security-auditor] unparseable pre-push line: '$line'. BLOCKING." >&2
    exit 1
  fi
  [[ "$lsha" =~ $ZERO_RE ]] && continue
  case "$SEEN" in *" $lsha "*) continue ;; esac
  SEEN="$SEEN$lsha "
  RANGE="origin/master...$lsha"
  REF_RC=0
  REF_DIFF=$(git diff "${DIFF_FLAGS[@]}" "$RANGE" 2>/dev/null) || REF_RC=$?
  [ "$REF_RC" -ne 0 ] && scope_fail "no diff for '$RANGE' (exit $REF_RC)"
  [ -n "$REF_DIFF" ] && ANY_DIFF=1
  HIST_RC=0
  git log -p --cc "${DIFF_FLAGS[@]}" --format= "origin/master..$lsha" >>"$HIST_FILE" 2>/dev/null || HIST_RC=$?
  if [ "$HIST_RC" -ne 0 ]; then
    echo "[security-auditor] reading the commits of '$lsha' failed (exit $HIST_RC) — BLOCKING." >&2
    exit 1
  fi
  ENV_RC=0
  git log --cc --no-renames --name-only -z --diff-filter=d --no-show-signature --format= "origin/master..$lsha" >>"$ENV_FILE" 2>/dev/null || ENV_RC=$?
  if [ "$ENV_RC" -ne 0 ]; then
    echo "[security-auditor] listing the files of the commits of '$lsha' failed (exit $ENV_RC) — BLOCKING." >&2
    exit 1
  fi
  RANGES+=("$RANGE")
  RANGE_REFS+=("$lref")
  DIFF_FULL+="# ref $lref $RANGE
$REF_DIFF
"
done <<<"$PUSH_LINES"

if [ "${#RANGES[@]}" -eq 0 ]; then
  echo "[security-auditor] deletion only, nothing to audit. Skipping."
  exit 0
fi

NET_FILE=$(mktemp)
printf '%s' "$DIFF_FULL" >"$NET_FILE"
HIST_SCAN_RC=0
HIST_LINES=$(secret_lines 50 hist=1 mode=net "$NET_FILE" mode=hist "$HIST_FILE") || HIST_SCAN_RC=$?
if [ "$HIST_SCAN_RC" -ne 0 ]; then
  echo "[security-auditor] pushed-history secret-pattern scan failed (exit $HIST_SCAN_RC) — BLOCKING." >&2
  exit 1
fi

ENV_RE='(^|/)[A-Za-z0-9_.-]*\.env(rc|[-_.][A-Za-z0-9_.-]+)?$'
ENV_EXAMPLE_RE='(^|/)\.env\.example$'
ENV_SEEN=$'\n'
ENV_LINES=""
while IFS= read -r -d '' p; do
  [[ "$p" =~ $ENV_RE ]] || continue
  [[ "$p" =~ $ENV_EXAMPLE_RE ]] && continue
  case "$ENV_SEEN" in *$'\n'"$p"$'\n'*) continue ;; esac
  ENV_SEEN+="$p"$'\n'
  ENV_LINES+="+++ b/$p"$'\n'
done <"$ENV_FILE"
if [ -n "$ENV_LINES" ]; then
  HIST_LINES="${HIST_LINES:+$HIST_LINES
}${ENV_LINES%$'\n'}"
fi

if [ "$ANY_DIFF" -eq 0 ] && [ -z "$HIST_LINES" ]; then
  echo "[security-auditor] No diff to audit. Skipping."
  exit 0
fi

DIFF_LINES=$(printf '%s' "$DIFF_FULL" | wc -l)
MAX_DIFF_LINES=3000

echo "[security-auditor] Auditing changes before push ($DIFF_LINES lines)..."

# For large diffs, filter to security-sensitive files only; a large diff also shows the other files of securityPaths
if [ "$DIFF_LINES" -gt "$MAX_DIFF_LINES" ]; then
  echo "[security-auditor] Diff too large ($DIFF_LINES lines). Filtering to security-sensitive files..."
  DIFF=""
  SHARE=$((MAX_DIFF_LINES / ${#RANGES[@]}))
  PRESENT_PATHS=(
    '*.env*' '**/migrations/**' '**/admin.*' '**/auth/**'
    '**/middleware.*' '**/proxy.*' '**/actions.*' '**/route.ts'
    '**/server.ts' '**/*schema*' '**/*security*' '**/next.config.*'
    '**/*.sql' '**/fsrs.*'
  )
  TEST_RE='\.(test|spec|testkit)\.[cm]?[jt]sx?$|\.mutations\.json$'
  # The files that only securityPaths selects: its globs, minus PRESENT_PATHS, minus test files.
  LIST_RC=0
  SEC_PATHS=$(node -e '
const list = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).securityPaths
if (!list.every((p) => typeof p === "string" && p)) process.exit(1)
process.stdout.write(list.join("\n"))
' "$(dirname "${BASH_SOURCE[0]}")/../pipeline.json") || LIST_RC=$?
  if [ "$LIST_RC" -ne 0 ] || [ -z "$SEC_PATHS" ]; then
    echo "[security-auditor] reading securityPaths from pipeline.json failed (exit $LIST_RC) — BLOCKING." >&2
    exit 1
  fi
  ADDED_SPEC=()
  while IFS= read -r p; do ADDED_SPEC+=(":(glob)$p"); done <<<"$SEC_PATHS"
  for p in "${PRESENT_PATHS[@]}" '*.test.*'; do ADDED_SPEC+=(":(exclude)$p"); done
  NAMES_FILE=$(mktemp)
  for i in "${!RANGES[@]}"; do
    r="${RANGES[$i]}"
    # The test code of PRESENT_PATHS, by literal name: a glob would also match a .sql file or a folder.
    TEST_NAMES_RC=0
    git diff --no-color --name-only --no-renames -z "$r" -- "${PRESENT_PATHS[@]}" \
      >"$NAMES_FILE" 2>/dev/null || TEST_NAMES_RC=$?
    if [ "$TEST_NAMES_RC" -ne 0 ]; then
      echo "[security-auditor] listing the test files of '$r' failed (exit $TEST_NAMES_RC) — BLOCKING." >&2
      exit 1
    fi
    PART_SPEC=("${PRESENT_PATHS[@]}")
    TESTS_SPEC=()
    while IFS= read -r -d '' p; do
      [[ "$p" =~ $TEST_RE ]] || continue
      PART_SPEC+=(":(exclude,literal)$p")
      TESTS_SPEC+=(":(literal)$p")
    done <"$NAMES_FILE"
    FILTER_RC=0
    PART=$(git diff "${DIFF_FLAGS[@]}" "$r" -- \
      "${PART_SPEC[@]}" 2>/dev/null) || FILTER_RC=$?
    if [ "$FILTER_RC" -ne 0 ]; then
      echo "[security-auditor] filtering '$r' to security-sensitive files failed (exit $FILTER_RC) — BLOCKING." >&2
      exit 1
    fi
    ADDED_RC=0
    ADDED=$(git diff "${DIFF_FLAGS[@]}" "$r" -- "${ADDED_SPEC[@]}" 2>/dev/null) || ADDED_RC=$?
    if [ "$ADDED_RC" -ne 0 ]; then
      echo "[security-auditor] adding the other files of securityPaths of '$r' failed (exit $ADDED_RC) — BLOCKING." >&2
      exit 1
    fi
    TESTS=""
    # No name, no read: git reads an empty pathspec as every file.
    if [ "${#TESTS_SPEC[@]}" -gt 0 ]; then
      TESTS_RC=0
      TESTS=$(git diff "${DIFF_FLAGS[@]}" "$r" -- "${TESTS_SPEC[@]}" 2>/dev/null) || TESTS_RC=$?
      if [ "$TESTS_RC" -ne 0 ]; then
        echo "[security-auditor] adding the test files of '$r' failed (exit $TESTS_RC) — BLOCKING." >&2
        exit 1
      fi
    fi
    WHAT=""
    if [ -z "$PART$TESTS" ]; then
      STAT_RC=0
      PART=$(git diff --no-textconv --no-ext-diff --no-color "$r" --stat 2>/dev/null) || STAT_RC=$?
      if [ "$STAT_RC" -ne 0 ]; then
        echo "[security-auditor] stat of '$r' failed (exit $STAT_RC) — BLOCKING." >&2
        exit 1
      fi
      [ -n "$ADDED" ] || WHAT=" stat"
      # No present selection: the added files come first, so the cut drops the stat before them.
      PART="${ADDED:+$ADDED
}$PART"
    elif [ -n "$ADDED" ]; then
      # The added files come after the present selection, so the cut drops them before it.
      PART="${PART:+$PART
}$ADDED"
    fi
    # The test files come last, so the cut drops them first.
    [ -z "$TESTS" ] || PART="${PART:+$PART
}$TESTS"
    PART_LINES=$(printf '%s\n' "$PART" | wc -l)
    if [ "$PART_LINES" -gt "$SHARE" ]; then
      echo "[security-auditor] Filtered diff of ${RANGE_REFS[$i]} still large ($PART_LINES lines). Truncating to $SHARE lines."
      # Use awk instead of head to avoid SIGPIPE (exit 141) under `set -o pipefail`.
      PART=$(printf '%s\n' "$PART" | awk -v max="$SHARE" 'NR <= max')
      PART="$PART
... (truncated ${RANGE_REFS[$i]}$WHAT — $PART_LINES total lines, showing first $SHARE)"
      # The names of the changed files stay after a cut: the two security selections first, then the others.
      NAMES_RC=0
      {
        git diff --name-only --no-renames -z "$r" -- "${PRESENT_PATHS[@]}" &&
          git diff --name-only --no-renames -z "$r" -- "${ADDED_SPEC[@]}" &&
          git diff --name-only --no-renames -z "$r"
      } >"$NAMES_FILE" 2>/dev/null || NAMES_RC=$?
      if [ "$NAMES_RC" -ne 0 ]; then
        echo "[security-auditor] listing the changed files of '$r' failed (exit $NAMES_RC) — BLOCKING." >&2
        exit 1
      fi
      declare -A NAMED=()
      NAME_COUNT=0
      NAMES="changed files of ${RANGE_REFS[$i]}:"
      while IFS= read -r -d '' p; do
        [ -z "${NAMED["$p"]:-}" ] || continue
        NAMED["$p"]=1
        NAME_COUNT=$((NAME_COUNT + 1))
        [ "$NAME_COUNT" -gt 500 ] || NAMES+=$'\n'"- ${p//[[:cntrl:]]/?}"
      done <"$NAMES_FILE"
      [ "$NAME_COUNT" -le 500 ] || NAMES+=$'\n'"... and $((NAME_COUNT - 500)) more"
      PART="$PART
$NAMES"
    fi
    if [ -n "$PART" ]; then
      DIFF+="# ref ${RANGE_REFS[$i]} $r
$PART
"
    fi
  done

  if [ -z "$DIFF" ]; then
    echo "[security-auditor] ${RANGES[*]} filtered to no security-sensitive file and its stat is" >&2
    echo "  empty, so there is nothing to audit for a diff of $DIFF_LINES lines. BLOCKING." >&2
    exit 1
  fi

  SECRET_RC=0
  SECRET_LINES=$(secret_lines 200 "$NET_FILE") || SECRET_RC=$?
  if [ "$SECRET_RC" -ne 0 ]; then
    echo "[security-auditor] secret-pattern scan failed (exit $SECRET_RC) — BLOCKING." >&2
    exit 1
  fi
  if [ -n "$SECRET_LINES" ]; then
    DIFF+="# secret-pattern candidates (path + line only, from all files)
$SECRET_LINES
"
  fi
else
  DIFF="$DIFF_FULL"
fi

if [ -n "$HIST_LINES" ]; then
  DIFF+="# key-like lines added by a pushed commit and not in the net diff at this path, and .env paths a pushed commit adds or modifies (stays in the pushed history; a real credential here is CRITICAL)
$HIST_LINES
"
fi

TIMEOUT_BIN=$(command -v timeout) || {
  echo "[security-auditor] \`timeout\` not found — refusing to run the audit unbounded. Push blocked."
  exit 1
}

TMPFILE=$(mktemp)
cat "$REPO_ROOT/.claude/agents/security-auditor.md" > "$TMPFILE"
printf "\n---\n\n## Diff being pushed:\n\n\`\`\`diff\n%s\n\`\`\`\n\nAudit this diff now. Output your findings in the format specified above.\nIMPORTANT: If you find any CRITICAL or HIGH issues, end with a line starting with BLOCKED (e.g. 'BLOCKED: reason').\nIf no CRITICAL or HIGH issues, end with a line containing only: APPROVED" "$DIFF" >> "$TMPFILE"

# Timeout to prevent hanging. Raised 120s -> 300s on 2026-08-16 because 120 was too small for a
# legitimately-sized security diff, not because anything hung.
#
# Measured: a push carrying three migrations (`answer_matches` + the four repointed text graders —
# five functions, 981 added lines of SQL, a ~70KB prompt after the agent definition is prepended)
# needs ~197s. It timed out at the 120s cap TWICE on an idle machine, and the filtered diff was only
# 1012 lines — well under MAX_DIFF_LINES, so truncation was never the issue. The audit itself passed
# on the merits when given room (APPROVED).
#
# This does NOT weaken the gate — it is still fail-closed: a timeout still blocks the push, and no
# fallback approval exists. It makes the audit MORE likely to complete rather than less. The real
# risk of an under-sized budget is that every multi-migration PR becomes unpushable, which is what
# pushes people toward `--no-verify` — the one thing this hook must never make tempting.
AUDIT_TIMEOUT_SECS=300

OUTPUT=$("$TIMEOUT_BIN" -k 10 "$AUDIT_TIMEOUT_SECS" env -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT -u ANTHROPIC_DEFAULT_SONNET_MODEL claude --print \
  --model sonnet \
  --restricted \
  --strict-mcp-config \
  --tools "Read,Grep,Glob" \
  --no-session-persistence < "$TMPFILE" 2>&1) || {
  EXIT_CODE=$?
  rm -f "$TMPFILE"
  if [ -n "$HIST_LINES" ]; then
    DIFF_FULL+="$HIST_LINES
"
  fi
  if [ "$EXIT_CODE" -eq 124 ] || [ "$EXIT_CODE" -eq 137 ]; then
    echo "[security-auditor] Timed out after ${AUDIT_TIMEOUT_SECS}s. Push will be BLOCKED — running a diagnostic scan first..."
    # Diagnostic scan only. It can add a block reason, never remove one: finding nothing falls
    # through to fail_closed_no_llm_output, which exits 1 regardless. It never approves.
    ISSUES=0

    # Check for .env files in diff
    if grep -q '^\+\+\+ b/.*\.env' <<<"$DIFF_FULL"; then
      echo "[CRITICAL] .env file being committed!"
      ISSUES=$((ISSUES + 1))
    fi

    # Check for hardcoded secrets
    if grep -qE '^\+.*(eyJ|sk_live_|service_role|-----BEGIN)' <<<"$DIFF_FULL"; then
      echo "[CRITICAL] Potential secret/credential in diff!"
      ISSUES=$((ISSUES + 1))
    fi

    # Check for SELECT * on questions
    if grep -qE "^\+.*select\('\*'\).*questions|^\+.*SELECT \* FROM questions" <<<"$DIFF_FULL"; then
      echo "[CRITICAL] Direct SELECT * on questions table (answer exposure risk)!"
      ISSUES=$((ISSUES + 1))
    fi

    # Check for adminClient in added lines of app/ files
    if awk '/^\+\+\+ b\/apps\/web\/app\/.*\.tsx?/{found=1} /^\+\+\+ b\//{if(!/apps\/web\/app\//)found=0} found && /^\+[^+]/ && /adminClient/{print; exit}' <<<"$DIFF_FULL" | grep -q 'adminClient'; then
      echo "[HIGH] adminClient used in app/ code!"
      ISSUES=$((ISSUES + 1))
    fi

    if [ "$ISSUES" -gt 0 ]; then
      echo "[security-auditor] Found $ISSUES issue(s) in fallback scan. Push blocked."
      exit 1
    fi
    fail_closed_no_llm_output
  fi
  echo "[security-auditor] Agent failed (exit $EXIT_CODE). Push will be BLOCKED — running a diagnostic scan first..."
  # Same diagnostic scan as the timeout branch, and the same contract: it can add a block reason,
  # never remove one. Finding nothing falls through to fail_closed_no_llm_output, which exits 1.
  ISSUES=0
  if grep -q '^\+\+\+ b/.*\.env' <<<"$DIFF_FULL"; then
    echo "[CRITICAL] .env file being committed!"
    ISSUES=$((ISSUES + 1))
  fi
  if grep -qE '^\+.*(eyJ|sk_live_|service_role|-----BEGIN)' <<<"$DIFF_FULL"; then
    echo "[CRITICAL] Potential secret/credential in diff!"
    ISSUES=$((ISSUES + 1))
  fi
  if grep -qE "^\+.*select\('\*'\).*questions|^\+.*SELECT \* FROM questions" <<<"$DIFF_FULL"; then
    echo "[CRITICAL] Direct SELECT * on questions table (answer exposure risk)!"
    ISSUES=$((ISSUES + 1))
  fi
  # Check for adminClient in added lines of app/ files
  if awk '/^\+\+\+ b\/apps\/web\/app\/.*\.tsx?/{found=1} /^\+\+\+ b\//{if(!/apps\/web\/app\//)found=0} found && /^\+[^+]/ && /adminClient/{print; exit}' <<<"$DIFF_FULL" | grep -q 'adminClient'; then
    echo "[HIGH] adminClient used in app/ code!"
    ISSUES=$((ISSUES + 1))
  fi
  if [ "$ISSUES" -gt 0 ]; then
    echo "[security-auditor] Found $ISSUES issue(s) in fallback scan. Push blocked."
    exit 1
  fi
  fail_closed_no_llm_output
}

rm -f "$TMPFILE"
echo "$OUTPUT"

if parse_verdict "$OUTPUT"; then
  echo "[security-auditor] Push approved."
  exit 0
fi
echo ""
echo "[security-auditor] Push blocked. Fix CRITICAL/HIGH findings above."
exit 1
# Check-id: CHK-SEC-01 — Blocks a push when the security auditor finds a vulnerability
