## 7. Guard Tests
Rules for tests of hooks and guards. The `MUTATION:` section applies to every test.
### Verification Must Construct the FAILING Configuration, Not Only the Passing One
A gate, mode or flag exists to catch a CLASS of input. The suite needs a fixture that IS that
input, not one the input is logically derivable from. A green suite and a live defect coexist
whenever every fixture is drawn from the subset the gate already passes — the run reports success
and has checked nothing.
Two shapes that produce it: an option that NARROWS the run (a `--guard`-style single-file filter
makes a cross-file defect unreachable from the corpus), and a fixture that satisfies the assertion
by a path the flag under test does not sit on (a dirty-tree check edited a TRACKED file, so the
flag guarding UNTRACKED ones was never consulted).
Before trusting a gate's tests: name the defect class, name the input that triggers it, point at
the fixture that builds it. No such fixture, no coverage — whatever the pass count says.
### Every Guard Carries a Planted Red and a Planted Green Control
A guard's suite holds a `// CONTROL: red` test (planted violation → the guard, SPAWNED, exits with
its blocking code) and a `// CONTROL: green` test (clean input → exit 0). A test importing a pure
function is not a control: it never reaches the exit wiring.
A control is graded, not declared. The guard's `.mutations.json` carries `<base>-always-passes`
(blocking exit forced to 0 — every red control goes red) and `<base>-always-blocks` (every green
control goes red); each control links to its entry with `// GROUP:`.
`.claude/controls.test.mjs` enforces this in CI against `.claude/pipeline.json` `guards`, which
must equal the wired guard set. An exemption states its reason there.
A commit adding a code path to an existing guard adds, in the same commit, a `.mutations.json`
entry breaking that path and a test linked to it by `// GROUP:`.
### A `MUTATION:` Comment Is a Prose Claim, Subject to §10
A `// MUTATION: <break>` line asserts `<break>` turns THIS test red — a behaviour claim, governed by §10 like any other comment. List only mechanisms the fixture can actually REACH: naming two mechanisms where one is unreachable (an earlier guard rejects the input first) silently overclaims. Verify by reverting ONLY the named mechanism — exactly those tests should go red; a superset is under-specific, green is false. Where a mechanism can't be reached, say so rather than implying coverage.
**Naming a reachable mechanism isn't enough — the described FAILURE MODE must be true too.** A comment can name a real break yet mischaracterize how it fails (claims "pass silently", actually throws downstream). Reddening proves the mechanism, not the account of HOW — verify by reading the actual output, not predicting it.
**A guard that splits a file into lines strips the `\r` first.** No `$`-anchored pattern matches past a CRLF carriage return, so a Windows-authored file reads as having none of what the guard looks for — silently, and fail-open.
**Verify the mutation actually APPLIED before reading the result** — a `sed` with a non-matching anchor is a silent no-op, indistinguishable from an unpinned test (both report SURVIVED). Check the edit landed before concluding anything.
Re-derive rather than trust an audit claim: `node .claude/hooks/run-mutations.mjs` re-runs every encoded claim; `--coverage` reports each suite's claim sites, how many a marker links, and the encoded count.
**Link a comment to the mutations that grade it with `// GROUP: <id>, <id>` above or inside the test.** Every id must name a mutation in the data file: `--coverage` reports a dangling one and exits non-zero; the grading run throws on it before anything is graded. `--coverage` is the only claim count — a `grep` for the token also counts test titles and string fixtures, which the parser excludes, so the two disagree by construction.
### Both Halves of a Two-Sided Gate Must Compare Tokens the Same Way
When one half of a check decides what a change ADDED and another decides what SURVIVES elsewhere, both must use IDENTICAL matching semantics — a split is invisible per-half in review and shows up only as a wrong verdict on a crossing input. (E.g., one half anchored token boundaries, the other used substring `grep -F`; an unrelated superstring then counted as a surviving occurrence.) The tell is a fix applied to one side of a comparison — find the other place that must agree and correct both, or state why they legitimately differ.
