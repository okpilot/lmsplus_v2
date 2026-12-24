import { SignOutButton } from '@/app/app/_components/sign-out-button'
import { safeNextPath } from '@/lib/auth/safe-next-path'
import { IdentityForm } from './_components/identity-form'
import { loadIdentityPage } from './_lib/load-identity-page'

type Props = {
  searchParams: Promise<{ next?: string | string[] }>
}

export default async function IdentityPage({ searchParams }: Readonly<Props>) {
  const next = safeNextPath((await searchParams).next)
  const { name } = await loadIdentityPage(next)

  return (
    <main className="flex min-h-screen items-center justify-center px-gutter py-section">
      <div className="flex w-full max-w-reading flex-col items-center gap-4">
        <div className="w-full">
          <IdentityForm name={name} nextPath={next} />
        </div>
        <SignOutButton />
      </div>
    </main>
  )
}
