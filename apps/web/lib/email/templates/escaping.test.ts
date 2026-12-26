// @vitest-environment node
// R-INPUT-06: each e-mail template encodes the texts that it gets.
// 1. In the app code, only the files in TEMPLATES have markup in a template literal. App code: the
//    files of `isAppCode` in `source-files.ts` that git tracks. Markup is `<` and then a letter,
//    `/`, `!`, `?` or a value.
// 2. Each function that these files export, without `esc`, gets a text with markup in each field that
//    has no fixed set of values, once for each mode. In its `html`, `<`, `>`, `"` and `&` of
//    each such text are encoded.
// Not covered:
// - scripts and tests, and files that are not `.ts` or `.tsx`;
// - markup in a plain string, markup that is joined with `+` or read from a file;
// - a link with a wrong address in valid text;
// - a text that a template makes itself, such as its fixed lines and dates;
// - a text that shows only with an empty field, or with an equal old and new time or mode;
// - the sign `'`, the subject line and the plain text of an e-mail.
import ts from 'typescript'
import { beforeAll, describe, expect, it } from 'vitest'
import { nodesOf } from '@/scripts/code-rules/endpoint-analysis'
import { parseSource, readAppCode } from '@/scripts/code-rules/source-files'
import * as internalExamCode from './internal-exam-code'
import * as loginInstructions from './login-instructions'
import * as recoveryCode from './recovery-code'
import * as sittingCode from './sitting-code'
import * as sittingNotice from './sitting-notice'

const TEMPLATES: Record<string, object> = {
  'internal-exam-code.ts': internalExamCode,
  'login-instructions.ts': loginInstructions,
  'recovery-code.ts': recoveryCode,
  'sitting-code.ts': sittingCode,
  'sitting-notice.ts': sittingNotice,
}

const RAW = '<img src=x>"&'
const ENCODED = '&lt;img src=x&gt;&quot;&amp;'

type Case = [name: string, html: string, texts: number]

/** One builder with its arguments. `Required` makes the type check fail when a field is missing. */
const built = <Args>(
  build: (args: Args) => { html: string },
  args: Required<NoInfer<Args>>,
  texts: number,
): Case => [build.name, build(args).html, texts]

type CodeMode = Parameters<typeof sittingCode.sittingCodeEmail>[0]['mode']
type NoticeMode = Parameters<typeof sittingNotice.sittingChangedEmail>[0]['newMode']

const codeCase = (mode: CodeMode) =>
  built(
    sittingCode.sittingCodeEmail,
    {
      studentName: RAW,
      subjectName: RAW,
      code: RAW,
      scheduledAt: RAW,
      mode,
      examUrl: RAW,
    },
    5,
  )

const changedCase = (oldMode: NoticeMode, newMode: NoticeMode) =>
  built(
    sittingNotice.sittingChangedEmail,
    {
      studentName: RAW,
      subjects: [RAW, RAW],
      oldAt: RAW,
      newAt: `new ${RAW}`,
      oldMode,
      newMode,
      examUrl: RAW,
    },
    5,
  )

// `Record` makes the type check fail when a mode is missing.
const CODE_CASES: Record<CodeMode, Case> = {
  remote: codeCase('remote'),
  in_person: codeCase('in_person'),
}
const CHANGED_CASES: Record<NoticeMode, Case> = {
  remote: changedCase('in_person', 'remote'),
  in_person: changedCase('remote', 'in_person'),
}

/**
 * The number is how often the `html` shows a text from the arguments. A date field shows none, except
 * `expiresAt`: `formatExpiry` gives a text that is no date back.
 */
const CASES: Case[] = [
  built(
    internalExamCode.internalExamCodeEmail,
    { studentName: RAW, subjectName: RAW, code: RAW, expiresAt: RAW, examUrl: RAW },
    6,
  ),
  built(
    loginInstructions.loginInstructionsEmail,
    { fullName: RAW, email: RAW, setPasswordUrl: RAW, loginUrl: RAW },
    5,
  ),
  built(recoveryCode.recoveryCodeEmail, { code: RAW }, 1),
  ...Object.values(CODE_CASES),
  ...Object.values(CHANGED_CASES),
  built(
    sittingNotice.sittingCancelledEmail,
    { studentName: RAW, subjects: [RAW, RAW], scheduledAt: RAW },
    3,
  ),
  built(
    sittingNotice.entryRemovedEmail,
    { studentName: RAW, subjectName: RAW, passedAt: RAW, scheduledAt: RAW },
    2,
  ),
]

/** How often a text from the arguments stands in the html, and how often it is encoded. */
const textsIn = (html: string) => ({
  all: html.split('img').length - 1,
  encoded: html.split(ENCODED).length - 1,
})

const hasMarkup = (file: ts.SourceFile) =>
  nodesOf(file).some(
    (node) => ts.isTemplateLiteral(node) && /<(?:[a-z/!?]|\$\{)/i.test(node.getText()),
  )

let files: ReturnType<typeof readAppCode>

beforeAll(() => {
  files = readAppCode()
}, 60_000)

describe('markup in a template literal', () => {
  it('stands in the e-mail templates only', () => {
    const found = [...files].filter(([, file]) => hasMarkup(file)).map(([path]) => path)
    expect(found.sort()).toEqual(
      Object.keys(TEMPLATES).map((name) => `apps/web/lib/email/templates/${name}`),
    )
  })

  it.each([
    ['a tag around a value', `\`<p>\${a}</p>\``, true],
    ['a tag that another literal closes', `\`<a href="\${a}\``, true],
    ['an end tag', `\`\${a}</p>\``, true],
    ['a tag in capitals', `\`<P>\${a}\``, true],
    ['a tag and no value', `\`<br />\``, true],
    ['a tag with a value as its name', `\`<\${tag}>\``, true],
    ['a comment', `\`<!-- \${a} -->\``, true],
    ['an XML line', `\`<?xml \${a}?>\``, true],
    ['a tag in JSX', `<p>{\`\${a}\`}</p>`, false],
    ['no tag', `\`\${a} < \${b}\``, false],
  ])('is read with %s', (_name, text, expected) => {
    expect(hasMarkup(parseSource('x.tsx', text))).toBe(expected)
  })
})

describe('e-mail templates', () => {
  it('have a case for each export', () => {
    const exported = Object.values(TEMPLATES).flatMap((module) => Object.keys(module))
    const names = new Set(CASES.map(([name]) => name))
    expect(exported.sort()).toEqual(['esc', ...names].sort())
  })

  it.each(CASES)('encode each text in %s, case %#', (_name, html, texts) => {
    expect(textsIn(html)).toEqual({ all: texts, encoded: texts })
  })

  it.each([
    ['an encoded text', `<p>${ENCODED}</p>`, { all: 1, encoded: 1 }],
    ['one raw text of two', `<p>${ENCODED}</p><p>${RAW}</p>`, { all: 2, encoded: 1 }],
    ['a raw first word', `<p>${ENCODED}</p><p><img</p>`, { all: 2, encoded: 1 }],
    ['a raw "', '&lt;img src=x&gt;"&amp;', { all: 1, encoded: 0 }],
    ['a raw &', '&lt;img src=x&gt;&quot;&', { all: 1, encoded: 0 }],
    ['a raw <', '<img src=x&gt;&quot;&amp;', { all: 1, encoded: 0 }],
    ['a raw >', '&lt;img src=x>&quot;&amp;', { all: 1, encoded: 0 }],
  ])('are read with %s', (_name, html, expected) => {
    expect(textsIn(html)).toEqual(expected)
  })
})
