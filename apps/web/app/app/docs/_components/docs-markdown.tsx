import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Prose, ProseCode, ProseList, ProseP, ProseStrong } from '@/components/kit/prose'
import { Link } from '@/components/ui/link'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

const REMARK_PLUGINS = [remarkGfm]

/** A link to another site opens in a new tab. */
function DocLink({
  href = '#',
  children,
}: Readonly<{ href?: string; children?: React.ReactNode }>) {
  if (!href.startsWith('http')) return <Link href={href}>{children}</Link>
  return (
    <Link href={href} target="_blank" rel="noreferrer">
      {children}
    </Link>
  )
}

const COMPONENTS: Components = {
  p: ({ children }) => <ProseP>{children}</ProseP>,
  ul: ({ children }) => <ProseList>{children}</ProseList>,
  ol: ({ children }) => <ProseList ordered>{children}</ProseList>,
  table: ({ children }) => <Table interactive={false}>{children}</Table>,
  thead: ({ children }) => <TableHeader>{children}</TableHeader>,
  tbody: ({ children }) => <TableBody>{children}</TableBody>,
  tr: ({ children }) => <TableRow>{children}</TableRow>,
  th: ({ children }) => <TableHead>{children}</TableHead>,
  td: ({ children }) => <TableCell>{children}</TableCell>,
  strong: ({ children }) => <ProseStrong>{children}</ProseStrong>,
  a: ({ href, children }) => <DocLink href={href}>{children}</DocLink>,
  code: ({ children }) => <ProseCode>{children}</ProseCode>,
}

/** The body of a docs section, in reading type. */
export function DocsMarkdown({ children }: Readonly<{ children: string }>) {
  return (
    <Prose>
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS} skipHtml>
        {children}
      </ReactMarkdown>
    </Prose>
  )
}
