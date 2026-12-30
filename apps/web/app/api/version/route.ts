export const dynamic = 'force-dynamic'

export function GET() {
  return Response.json(
    { version: process.env.VERCEL_DEPLOYMENT_ID ?? null, now: Date.now() },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
