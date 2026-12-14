import type { SimpleIcon } from 'simple-icons'

export type BrandIcon = Pick<SimpleIcon, 'slug' | 'title' | 'hex' | 'path'>

// Only load path pages represented in the first 60 results. A search can
// span pages, and several matching icons can use the same page.
export async function searchIcons(
  { icons, pages }: typeof import('virtual:brand-icons'),
  query: string,
): Promise<BrandIcon[]> {
  const matches = icons
    .filter((icon) => icon.title.toLowerCase().includes(query) || icon.slug.includes(query))
    .sort((a, b) => Number(!a.title.toLowerCase().startsWith(query)) - Number(!b.title.toLowerCase().startsWith(query)))
    .slice(0, 60)
  const paths = new Map<number, Promise<Record<string, string>>>()
  return Promise.all(
    matches.map(async ({ slug, title, hex, page }) => {
      const batch = paths.get(page) ?? pages[page]!()
      paths.set(page, batch)
      return { slug, title, hex, path: (await batch)[slug]! }
    }),
  )
}
