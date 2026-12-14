import type { Plugin } from 'vite'

// Keep the searchable metadata together. SVG paths account for almost all
// the bytes, so group them in export order (one page for the initial list).
const catalog = 'virtual:brand-icons'
const pageSize = 60

async function buildCatalog() {
  const icons = Object.values(await import('simple-icons')).filter((icon) => 'path' in icon)
  const pages: Record<string, string>[] = []
  const index = icons.map(({ slug, title, hex, path }, i) => {
    const page = Math.floor(i / pageSize)
    const paths = (pages[page] ??= {})
    paths[slug] = path
    return { slug, title, hex, page }
  })
  const loaders = pages.map((_, i) => `() => import('${catalog}/paths-${i}').then(m => m.default)`)
  return new Map([
    [catalog, `export const icons = ${JSON.stringify(index)}; export const pages = [${loaders.join(',')}]`],
    ...pages.map((paths, i) => [`${catalog}/paths-${i}`, `export default ${JSON.stringify(paths)}`] as const),
  ])
}

export function brandIcons(): Plugin {
  let modules: ReturnType<typeof buildCatalog> | undefined
  return {
    name: 'openchat:brand-icons',
    resolveId(id) {
      if (id === catalog || id.startsWith(`${catalog}/`)) return '\0' + id
    },
    async load(id) {
      if (!id.startsWith('\0' + catalog)) return
      modules ??= buildCatalog()
      return (await modules).get(id.slice(1))
    },
  }
}
