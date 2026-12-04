import Link from 'next/link'

type Props = Readonly<{ studentName: string | null; sittingId?: string }>

export function InvigilationReportHeader({ studentName, sittingId }: Readonly<Props>) {
  return (
    <nav className="flex items-center gap-1.5 text-caption text-muted-foreground">
      <Link href="/app/invigilation" className="transition-colors hover:text-foreground">
        Exam invigilation
      </Link>
      <span>/</span>
      {sittingId ? (
        <Link
          href={`/app/invigilation/${sittingId}`}
          className="transition-colors hover:text-foreground"
        >
          Sitting
        </Link>
      ) : (
        <span>Sitting</span>
      )}
      <span>/</span>
      <span className="text-foreground">{studentName ?? 'Student'}</span>
    </nav>
  )
}
