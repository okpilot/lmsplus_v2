const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const authFile = join(__dirname, '../../apps/web/e2e/.auth/user.json')
const { cookies } = JSON.parse(readFileSync(authFile, 'utf8'))
const Cookie = cookies.map(({ name, value }) => `${name}=${value}`).join('; ')

module.exports = {
  ci: {
    collect: {
      startServerCommand: 'pnpm --filter @repo/web start',
      startServerReadyPattern: 'Ready in',
      startServerReadyTimeout: 60000,
      url: [
        'http://localhost:3000/app/dashboard',
        'http://localhost:3000/app/quiz',
        'http://localhost:3000/app/progress',
        'http://localhost:3000/app/reports',
      ],
      numberOfRuns: 3,
      settings: {
        onlyCategories: ['performance', 'accessibility', 'best-practices'],
        extraHeaders: JSON.stringify({ Cookie }),
      },
    },
    assert: {
      assertions: {
        'categories:accessibility': ['error', { minScore: 0.9 }],
        'categories:best-practices': ['error', { minScore: 0.9 }],
        'categories:performance': ['warn', { minScore: 0.6 }],
      },
    },
  },
}
