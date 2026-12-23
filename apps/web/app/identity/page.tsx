import { IdentityForm } from './_components/identity-form'
import { loadIdentityPage } from './_lib/load-identity-page'

export default async function IdentityPage() {
  const { name } = await loadIdentityPage()

  return (
    <main className="flex min-h-screen items-center justify-center px-gutter py-section">
      <div className="w-full max-w-reading">
        <IdentityForm name={name} />
      </div>
    </main>
  )
}
