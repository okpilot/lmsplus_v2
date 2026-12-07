import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import '@testing-library/jest-dom/vitest'

const documented = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../.env.example'),
  'utf8',
)
for (const [, name] of documented.matchAll(/^([A-Z_][A-Z0-9_]*)=/gm)) {
  if (name) delete process.env[name]
}
