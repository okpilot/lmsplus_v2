import { Card, CardContent } from '@/components/ui/card'
import { Heading } from '@/components/ui/heading'
import type { ReportExtension, ReportExtensionsResult } from '@/lib/queries/report-extensions'
import { formatUtc } from '@/lib/utils/format-utc'

const TIME = {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
} as const

function ExtensionItem({ extension }: Readonly<{ extension: ReportExtension }>) {
  return (
    <li className="space-y-1">
      <p className="text-caption text-muted-foreground">
        {`+${extension.addedMinutes} min · ${extension.grantedByName} · `}
        <time dateTime={extension.grantedAt}>{formatUtc(extension.grantedAt, TIME)}</time>
      </p>
      <p className="whitespace-pre-wrap min-w-0 wrap-anywhere text-body text-foreground">
        {extension.reason}
      </p>
    </li>
  )
}

export function StaffExtensions({ extensions }: Readonly<{ extensions: ReportExtensionsResult }>) {
  if (extensions.status === 'failed') {
    return (
      <Card>
        <CardContent className="space-y-stack">
          <Heading level={2}>Time extensions</Heading>
          <p role="alert" className="text-body text-muted-foreground">
            Time extensions could not be loaded.
          </p>
        </CardContent>
      </Card>
    )
  }
  if (extensions.extensions.length === 0) return null
  return (
    <Card>
      <CardContent className="space-y-stack">
        <Heading level={2}>Time extensions</Heading>
        <ul className="space-y-stack">
          {extensions.extensions.map((e) => (
            <ExtensionItem key={e.id} extension={e} />
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
