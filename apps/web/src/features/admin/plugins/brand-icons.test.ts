import { expect, it, vi } from 'vitest'

import { searchIcons } from './brand-icons'

it('prioritizes title prefixes, also matches slugs, and loads each matching page once', async () => {
  const icons = [
    { slug: 'exampledev', title: 'Example', hex: '123456', page: 0 },
    { slug: 'dev', title: 'Dev', hex: 'ABCDEF', page: 1 },
    { slug: 'tool', title: 'Tool for Developers', hex: 'ABC123', page: 1 },
    { slug: 'other', title: 'Other', hex: '123ABC', page: 2 },
  ]
  const pages = [
    vi.fn(async () => ({ exampledev: 'a' })),
    vi.fn(async () => ({ dev: 'b', tool: 'c' })),
    vi.fn(async () => ({ other: 'd' })),
  ]
  const matches = await searchIcons({ icons, pages }, 'dev')
  expect(matches.map((icon) => icon.path)).toEqual(['b', 'a', 'c'])
  expect(matches[0]).toEqual({ slug: 'dev', title: 'Dev', hex: 'ABCDEF', path: 'b' })
  expect(pages[1]).toHaveBeenCalledOnce()
  expect(pages[2]).not.toHaveBeenCalled()
})

it('limits the initial list to 60 and skips pages outside the visible results', async () => {
  const icons = Array.from({ length: 61 }, (_, i) => ({
    slug: String(i),
    title: String(i),
    hex: '111111',
    page: i < 60 ? 0 : 1,
  }))
  const first = vi.fn(async () => Object.fromEntries(icons.slice(0, 60).map(({ slug }) => [slug, 'path'])))
  const second = vi.fn(async () => ({ '60': 'path' }))
  const catalog = { icons, pages: [first, second] }
  expect(await searchIcons(catalog, 'no matches')).toEqual([])
  expect(first).not.toHaveBeenCalled()
  expect(await searchIcons(catalog, '')).toHaveLength(60)
  expect(first).toHaveBeenCalledOnce()
  expect(second).not.toHaveBeenCalled()
})
