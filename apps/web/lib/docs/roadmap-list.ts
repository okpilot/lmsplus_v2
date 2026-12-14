import { REPO_URL } from './pages'

export type PlannedRow = { title: string; slug: string; issues: number[] }

const PLANNED_DIRECTIVE = /^<!-- planned-pages -->[ \t]*$/m

const escapeCell = (text: string) => text.replace(/[\\|]/g, '\\$&')

/** Markdown table of planned features: title linked to its docs page, issue links. */
export function renderPlannedTable(rows: PlannedRow[]): string {
  if (rows.length === 0) return 'No feature is planned.'
  const lines = rows.map(({ title, slug, issues }) => {
    const issueLinks = issues.map((n) => `[#${n}](${REPO_URL}/issues/${n})`).join(', ')
    return `| [${escapeCell(title)}](/app/docs/${slug}) | ${issueLinks} |`
  })
  return ['| Feature | Issue |', '| --- | --- |', ...lines].join('\n')
}

/** Replaces the `<!-- planned-pages -->` line with the planned-features table. */
export function expandDocDirectives(markdown: string, rows: PlannedRow[]): string {
  return markdown.replace(PLANNED_DIRECTIVE, () => renderPlannedTable(rows))
}
