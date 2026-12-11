// Covers: the first statement `await requireAdmin()` in the default export of page/layout/template/default,
// and in each exported HTTP-method function of route; route variable/specifier exports of a method are rejected.
// Exported generateMetadata/generateViewport must also await it first; metadata file conventions are banned here.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const ADMIN_DIR = __dirname
const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])
const GUARD_FILE = /^(page|layout|template|default|route)\.[jt]sx?$/
const METADATA_EXPORTS = new Set(['generateMetadata', 'generateViewport'])
const METADATA_FILE =
  /^(favicon|opengraph-image|twitter-image|icon|apple-icon|sitemap|robots|manifest)\./

type Kind = 'page' | 'route'

function guardFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  const entries = readdirSync(dir, { withFileTypes: true })
  const own = entries
    .filter((e) => e.isFile() && GUARD_FILE.test(e.name))
    .map((e) => join(dir, e.name))
  return own.concat(
    entries.filter((e) => e.isDirectory()).flatMap((e) => guardFiles(join(dir, e.name))),
  )
}

function allFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? allFiles(join(dir, e.name)) : [join(dir, e.name)],
  )
}

function hasModifier(node: ts.FunctionDeclaration, kind: ts.SyntaxKind): boolean {
  return (ts.getModifiers(node) ?? []).some((m) => m.kind === kind)
}

function isAwaitRequireAdmin(statement: ts.Statement | undefined): boolean {
  if (!statement || !ts.isExpressionStatement(statement)) return false
  const expr = statement.expression
  if (!ts.isAwaitExpression(expr) || !ts.isCallExpression(expr.expression)) return false
  const callee = expr.expression.expression
  return ts.isIdentifier(callee) && callee.text === 'requireAdmin'
}

function importsRequireAdmin(sf: ts.SourceFile): boolean {
  return sf.statements.some(
    (s) =>
      ts.isImportDeclaration(s) &&
      ts.isStringLiteral(s.moduleSpecifier) &&
      s.moduleSpecifier.text === '@/lib/auth/require-admin' &&
      s.importClause?.namedBindings !== undefined &&
      ts.isNamedImports(s.importClause.namedBindings) &&
      s.importClause.namedBindings.elements.some((el) => el.name.text === 'requireAdmin'),
  )
}

function hasMethodVariableExport(sf: ts.SourceFile): boolean {
  return sf.statements.some((s) => {
    if (ts.isVariableStatement(s) && hasExport(s)) {
      return s.declarationList.declarations.some(
        (d) => ts.isIdentifier(d.name) && HTTP_METHODS.has(d.name.text),
      )
    }
    if (ts.isExportDeclaration(s) && s.exportClause && ts.isNamedExports(s.exportClause)) {
      return s.exportClause.elements.some((el) => HTTP_METHODS.has(el.name.text))
    }
    return false
  })
}

function hasExport(node: ts.VariableStatement): boolean {
  return (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
}

function entryPoints(sf: ts.SourceFile, kind: Kind): ts.FunctionDeclaration[] {
  const fns = sf.statements.filter(ts.isFunctionDeclaration)
  if (kind === 'page') {
    return fns.filter(
      (f) =>
        hasModifier(f, ts.SyntaxKind.ExportKeyword) && hasModifier(f, ts.SyntaxKind.DefaultKeyword),
    )
  }
  return fns.filter(
    (f) =>
      hasModifier(f, ts.SyntaxKind.ExportKeyword) &&
      f.name !== undefined &&
      HTTP_METHODS.has(f.name.text),
  )
}

function isFunctionLike(
  node: ts.Expression | undefined,
): node is ts.ArrowFunction | ts.FunctionExpression {
  return node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node))
}

/** Body statements of each exported generateMetadata/generateViewport; undefined when it has no block body. */
function metadataBodies(sf: ts.SourceFile): (ts.NodeArray<ts.Statement> | undefined)[] {
  const bodies: (ts.NodeArray<ts.Statement> | undefined)[] = []
  for (const s of sf.statements) {
    if (ts.isFunctionDeclaration(s) && hasModifier(s, ts.SyntaxKind.ExportKeyword)) {
      if (s.name && METADATA_EXPORTS.has(s.name.text)) bodies.push(s.body?.statements)
    } else if (ts.isVariableStatement(s) && hasExport(s)) {
      for (const d of s.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !METADATA_EXPORTS.has(d.name.text)) continue
        const init = d.initializer
        bodies.push(
          isFunctionLike(init) && ts.isBlock(init.body) ? init.body.statements : undefined,
        )
      }
    }
  }
  return bodies
}

/** True when every entry point awaits requireAdmin() as its first statement and the import exists. */
function guardsFirst(source: string, kind: Kind): boolean {
  const sf = ts.createSourceFile('f.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const entries = entryPoints(sf, kind)
  if (entries.length === 0) return false
  if (kind === 'route' && hasMethodVariableExport(sf)) return false
  if (!metadataBodies(sf).every((b) => isAwaitRequireAdmin(b?.[0]))) return false
  return importsRequireAdmin(sf) && entries.every((f) => isAwaitRequireAdmin(f.body?.statements[0]))
}

const IMPORT = "import { requireAdmin } from '@/lib/auth/require-admin'\n"

describe('guard checker controls', () => {
  // CONTROL: green
  it('accepts a page whose default export awaits requireAdmin() first', () => {
    const src = `${IMPORT}export default async function P() {\n  await requireAdmin()\n  return null\n}`
    expect(guardsFirst(src, 'page')).toBe(true)
  })

  // CONTROL: green
  it('accepts a route whose every exported handler awaits requireAdmin() first', () => {
    const src = `${IMPORT}export async function GET() {\n  await requireAdmin()\n  return null\n}`
    expect(guardsFirst(src, 'route')).toBe(true)
  })

  // CONTROL: red
  it('rejects a page that calls requireAdmin() after another statement', () => {
    const src = `${IMPORT}export default async function P() {\n  const x = 1\n  await requireAdmin()\n  return x\n}`
    expect(guardsFirst(src, 'page')).toBe(false)
  })

  // CONTROL: red
  it('rejects a page whose guard lives only in a helper, not the default export', () => {
    const src = `${IMPORT}async function helper() {\n  await requireAdmin()\n}\nexport default async function P() {\n  return null\n}`
    expect(guardsFirst(src, 'page')).toBe(false)
  })

  // CONTROL: red
  it('rejects a page that does not import requireAdmin', () => {
    const src = `export default async function P() {\n  await requireAdmin()\n  return null\n}`
    expect(guardsFirst(src, 'page')).toBe(false)
  })

  // CONTROL: green
  it('accepts a layout whose default export awaits requireAdmin() first', () => {
    const src = `${IMPORT}export default async function L({ children }) {\n  await requireAdmin()\n  return children\n}`
    expect(guardsFirst(src, 'page')).toBe(true)
  })

  // CONTROL: red
  it('rejects a layout whose default export returns children without the guard', () => {
    const src = `${IMPORT}export default async function L({ children }) {\n  return children\n}`
    expect(guardsFirst(src, 'page')).toBe(false)
  })

  // CONTROL: red
  it('rejects a route that exports a handler as a const next to a guarded function', () => {
    const src = `${IMPORT}export async function GET() {\n  await requireAdmin()\n}\nexport const POST = async () => null`
    expect(guardsFirst(src, 'route')).toBe(false)
  })

  // CONTROL: red
  it('rejects a route that re-exports a handler under an HTTP method name', () => {
    const src = `${IMPORT}async function handler() {\n  return null\n}\nexport async function GET() {\n  await requireAdmin()\n}\nexport { handler as POST }`
    expect(guardsFirst(src, 'route')).toBe(false)
  })

  // CONTROL: green
  it('accepts a route that also exports a non-method const', () => {
    const src = `${IMPORT}export const dynamic = 'force-dynamic'\nexport async function GET() {\n  await requireAdmin()\n}`
    expect(guardsFirst(src, 'route')).toBe(true)
  })

  // CONTROL: red
  it('rejects a route with one unguarded exported handler', () => {
    const src = `${IMPORT}export async function GET() {\n  await requireAdmin()\n}\nexport async function POST() {\n  return null\n}`
    expect(guardsFirst(src, 'route')).toBe(false)
  })

  // CONTROL: red
  it('rejects a page whose exported generateMetadata lacks the guard', () => {
    const src = `${IMPORT}export async function generateMetadata() { return {} }\nexport default async function P() {\n  await requireAdmin()\n  return null\n}`
    expect(guardsFirst(src, 'page')).toBe(false)
  })

  // CONTROL: green
  it('accepts a page whose exported generateMetadata awaits requireAdmin() first', () => {
    const src = `${IMPORT}export async function generateMetadata() {\n  await requireAdmin()\n  return {}\n}\nexport default async function P() {\n  await requireAdmin()\n  return null\n}`
    expect(guardsFirst(src, 'page')).toBe(true)
  })
})

const ROOTS = [ADMIN_DIR, join(ADMIN_DIR, '..', 'docs')]

describe.each(ROOTS)('admin-only pages and route handlers under %s', (root) => {
  const files = guardFiles(root).map((f) => relative(root, f))

  it('discovers the pages including the root page and layout', () => {
    expect(files.filter((f) => f.endsWith('page.tsx')).length).toBeGreaterThan(0)
    expect(files).toContain('page.tsx')
    expect(files).toContain('layout.tsx')
  })

  it.each(files)('%s awaits requireAdmin() as the first statement of its entry point', (file) => {
    const source = readFileSync(join(root, file), 'utf8')
    const kind: Kind = /^route\./.test(basename(file)) ? 'route' : 'page'

    expect(guardsFirst(source, kind)).toBe(true)
  })

  it('has no metadata file conventions under the segment', () => {
    expect(allFiles(root).filter((f) => METADATA_FILE.test(basename(f)))).toEqual([])
  })
})

describe('docs root discovery', () => {
  const docsFiles = guardFiles(ROOTS[1] as string).map((f) => relative(ROOTS[1] as string, f))

  it('finds the docs layout, index page and [slug] page', () => {
    expect(docsFiles).toContain('layout.tsx')
    expect(docsFiles).toContain('page.tsx')
    expect(docsFiles).toContain(join('[slug]', 'page.tsx'))
  })
})
