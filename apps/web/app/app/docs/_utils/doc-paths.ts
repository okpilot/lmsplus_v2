export const DOCS_ROOT = '/app/docs'

export const docHref = (slug: string, sectionId?: string) =>
  sectionId ? `${DOCS_ROOT}/${slug}#${sectionId}` : `${DOCS_ROOT}/${slug}`

/** The slug of the page that the pathname shows; the docs root shows the default page. */
export function activeDocSlug(pathname: string, defaultSlug: string): string {
  return pathname.startsWith(`${DOCS_ROOT}/`) ? pathname.slice(DOCS_ROOT.length + 1) : defaultSlug
}
