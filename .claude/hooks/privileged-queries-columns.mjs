// Reads the column list of a query of the privileged client: the embedded tables with their hints.
// Used by privileged-queries-scan.mjs.
//
// A list that code builds is read from the whole expression. The reader follows each name to its
// declaration in app code, and each parameter of a function around the query to its callers. It may
// give a name too many.
// Not covered: a list from outside app code (a package, a request), the callers of a function that is
// called by another name or passed on, and the name of an embed that is not whole in one text, or that
// a text function such as replace() puts together.

const NAME = '[^,.:!()]+'
// A single dot is an aggregate function, `amount.sum()`. Three dots are a spread embed.
const START = '(?<=^|[,(:]|\\.{3})'
const EMBED = new RegExp(`${START}(${NAME}(?:!${NAME})*)\\(`, 'g')
/** `users!` at the end of a text: the hint stands in the next text. */
const CUT_AT_HINT = new RegExp(`${START}(${NAME}(?:!${NAME})*)!$`)
/** `(` or `!inner(` at the start of a text: the name stands in another text. */
const NO_NAME = new RegExp(`${START}(?:!${NAME})*\\(`)
const LAST_NAME = new RegExp(`${START}(${NAME}(?:!${NAME})*)$`)

/** The embeds in the texts of a column list, such as `users!inner`. */
export function embedsOf(texts) {
  // supabase-js drops the white space too. PostgREST permits a name in double quotes.
  const lists = texts.map((t) => t.replace(/[\s"]/g, ''))
  const isNameApart = lists.some((t) => NO_NAME.test(t))
  const found = lists.flatMap((t) => [
    ...[...t.matchAll(EMBED)].map((m) => m[1]),
    ...[CUT_AT_HINT, ...(isNameApart ? [LAST_NAME] : [])].map((r) => r.exec(t)?.[1]),
  ])
  return [...new Set(found.filter(Boolean))]
}

/**
 * @param {object} tools  { symbolOf, referencesOf, isOwn, isWrapper, unwrap, isConst } of the scan
 * @returns {{ textsOf: (columns) => string[], isReadable: (columns) => boolean }}
 */
export function columnReader(ts, tools) {
  const { symbolOf, referencesOf, isOwn, isWrapper, unwrap, isConst } = tools
  const isAccess = (n) => ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)
  const isTemplatePart = (n) =>
    ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)

  /** The values that a later statement gives to a name: `x = …`, `x += …`, `x.push(…)`. */
  function laterValues(id) {
    const values = []
    let n = id
    for (let p = n.parent; ; p = n.parent) {
      if (p.expression !== n) break
      if (ts.isCallExpression(p) && isAccess(n)) values.push(...p.arguments)
      else if (!isWrapper(p) && !isAccess(p)) break
      n = p
    }
    const p = n.parent
    const { FirstAssignment, LastAssignment } = ts.SyntaxKind
    const operator = ts.isBinaryExpression(p) && p.left === n ? p.operatorToken.kind : 0
    const isAssigned = operator >= FirstAssignment && operator <= LastAssignment
    return isAssigned ? [...values, p.right] : values
  }

  /** The calls of a function by its name, also as a member of an object. */
  function callsOf(fn) {
    const name = fn.name ?? fn.parent.name
    if (!name || !ts.isIdentifier(name)) return []
    return referencesOf(symbolOf(name))
      .map((id) => (isAccess(id.parent) && id.parent.name === id ? id.parent : id))
      .filter((callee) => ts.isCallExpression(callee.parent) && callee.parent.expression === callee)
      .map((callee) => callee.parent)
  }

  function textsOf(columns) {
    const texts = []
    const seen = new Set()
    // The functions around the query and around each caller. A parameter of one of them gets its
    // value from the callers. For any other function the walk read the arguments at the call.
    const open = new Set()
    const parameters = new Set()

    function readCallers(parameter) {
      const fn = parameter.parent
      const i = fn.parameters.indexOf(parameter)
      for (const call of callsOf(fn)) {
        openAround(call)
        const isPlain = !parameter.dotDotDotToken && !call.arguments.some(ts.isSpreadElement)
        for (const a of isPlain ? call.arguments.slice(i, i + 1) : call.arguments) read(a)
      }
    }
    function openAround(node) {
      for (let n = node.parent; n; n = n.parent) {
        if (!ts.isFunctionLike(n) || open.has(n)) continue
        open.add(n)
        for (const p of parameters) if (p.parent === n) readCallers(p)
      }
    }
    function readDeclaration(d) {
      const root = ts.isBindingElement(d) ? ts.walkUpBindingElementsAndPatterns(d) : d
      if (ts.isSourceFile(root)) return
      read(root)
      if (ts.isParameter(root) && !parameters.has(root)) {
        parameters.add(root)
        if (open.has(root.parent)) readCallers(root)
      }
      if (ts.isVariableDeclaration(root) && ts.isForOfStatement(root.parent.parent))
        read(root.parent.parent.expression)
    }
    function readName(id) {
      const symbol = symbolOf(id)
      if (!symbol || seen.has(symbol)) return
      seen.add(symbol)
      const own = (symbol.declarations ?? []).filter((d) => isOwn(d.getSourceFile()))
      own.forEach(readDeclaration)
      const isVariable = (d) =>
        ts.isVariableDeclaration(d) || ts.isBindingElement(d) || ts.isParameter(d)
      if (own.some(isVariable))
        for (const use of referencesOf(symbol)) laterValues(use).forEach(read)
    }
    function read(node) {
      if (seen.has(node) || ts.isTypeNode(node)) return
      seen.add(node)
      if (ts.isStringLiteralLike(node) || isTemplatePart(node)) texts.push(node.text)
      else if (ts.isIdentifier(node)) readName(node)
      else ts.forEachChild(node, read)
    }

    openAround(columns)
    read(columns)
    return texts
  }

  /** True when each part of the list is a literal or a constant. */
  function isReadable(columns) {
    const e = unwrap(columns)
    if (ts.isStringLiteralLike(e)) return true
    if (ts.isTemplateExpression(e)) return e.templateSpans.every((s) => isReadable(s.expression))
    if (ts.isConditionalExpression(e)) return isReadable(e.whenTrue) && isReadable(e.whenFalse)
    if (!ts.isIdentifier(e)) return false
    const d = symbolOf(e)?.valueDeclaration
    return d && ts.isVariableDeclaration(d) && isConst(d) && d.initializer
      ? isReadable(d.initializer)
      : false
  }

  return { textsOf, isReadable }
}
