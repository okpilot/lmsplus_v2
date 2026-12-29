/**
 * Dev-only script: generates a magic link for local login without sending an email.
 * Usage: npx tsx scripts/dev-login.ts [email]
 * Defaults to pilot.oleksandr@proton.me
 */
import { createLocalClient } from './local-client'

const email = process.argv[2] || 'pilot.oleksandr@proton.me'
const supabase = createLocalClient()

async function main() {
  const { data, error } = await supabase.auth.admin.generateLink({
    type: 'magiclink',
    email,
    options: { redirectTo: 'http://localhost:3000/auth/callback' },
  })

  if (error) {
    console.error('Error:', error.message)
    process.exit(1)
  }

  // The link from Supabase points to their domain — rewrite to localhost
  const props = data.properties
  const localLink = `http://localhost:3000/auth/callback?token_hash=${props.hashed_token}&type=magiclink`

  console.log(`\nMagic link for: ${email}`)
  console.log(`\n${localLink}\n`)
  console.log('Paste this URL in your browser to log in.\n')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
