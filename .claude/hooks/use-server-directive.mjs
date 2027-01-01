// The `'use server'` directive check of `.claude/pipeline.test.mjs`.

/**
 * True when `content` has `'use server'` in its directive prologue. Comments and earlier
 * directives such as `'use strict'` are walked past. The text in a comment does not count.
 */
export function declaresUseServer(content) {
  let i = 0
  while (i < content.length) {
    const c = content[i]
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '\uFEFF') {
      i += 1
    } else if (c === '/' && content[i + 1] === '/') {
      const nl = content.indexOf('\n', i)
      if (nl === -1) return false
      i = nl + 1
    } else if (c === '/' && content[i + 1] === '*') {
      const end = content.indexOf('*/', i + 2)
      if (end === -1) return false // unterminated comment — no prologue follows it
      i = end + 2
    } else if (c === "'" || c === '"') {
      const lit = readStringLiteral(content, i)
      if (lit === null) return false // unterminated literal — not a prologue
      // The end-of-statement check comes first: `'use server'.length` is not a directive.
      const next = endOfPrologueEntry(content, lit.end)
      if (next === -1) return false // the string was an expression, so the prologue is over
      if (lit.value === 'use server') return true
      i = next
    } else {
      return false // a statement — the prologue ended without the directive
    }
  }
  return false
}

/** Read the string literal starting at `i`. Returns null if it does not terminate on its line. */
function readStringLiteral(content, i) {
  const quote = content[i]
  let j = i + 1
  while (j < content.length) {
    const c = content[j]
    if (c === '\\') {
      j += 2
    } else if (c === quote) {
      return { value: content.slice(i + 1, j), end: j + 1 }
    } else if (c === '\n') {
      return null
    } else {
      j += 1
    }
  }
  return null
}

/**
 * Where the next prologue entry may start, or -1 if the statement did not end at the literal.
 * A `;` ends it. Without one it needs a line break, EOF or a comment.
 */
function endOfPrologueEntry(content, from) {
  let k = from
  while (content[k] === ' ' || content[k] === '\t' || content[k] === '\r') k += 1
  if (content[k] === ';') return k + 1
  if (k >= content.length || content[k] === '\n') return k
  if (content[k] === '/' && (content[k + 1] === '/' || content[k + 1] === '*')) return k
  return -1
}
