import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Plugin } from 'vite'

// Streamdown already selects Shiki's JS regex engine. Use Shiki's public
// building blocks so its default Oniguruma wasm fallback is never bundled.
const shiki = `
  import { createBundledHighlighter } from 'shiki/core'
  import { bundledLanguages } from 'shiki/langs'
  import { bundledThemes } from 'shiki/themes'
  import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
  export { bundledLanguages, bundledLanguagesInfo } from 'shiki/langs'
  export const createHighlighter = createBundledHighlighter({
    langs: bundledLanguages,
    themes: bundledThemes,
    engine: () => createJavaScriptRegexEngine({ forgiving: true }),
  })
`

// Rolldown can group modules but can't split a single prebuilt module.
// Restore module boundaries only in the two oversized upstream bundles.
export function markdownChunks(): Plugin {
  return {
    name: 'openchat:markdown-chunks',
    apply: 'build',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id === 'shiki' && importer?.includes('/@streamdown/code/')) {
        // Resolve subpaths from the plugin's own Shiki dependency.
        return importer + '?shiki-js'
      }
    },
    async load(id) {
      if (id.endsWith('?shiki-js')) return shiki
      const [file, part] = id.split('?')
      if (!file) return
      if (file.endsWith('/@shikijs/langs/dist/emacs-lisp.mjs')) {
        // The stdlib rules are ordered. Reassemble them before Shiki sees
        // the grammar, without modifying the shared, frozen original.
        const { default: [source] } = await import(pathToFileURL(file).href)
        const grammar = structuredClone(source)
        const patterns = grammar.repository.stdlib.patterns
        const rest = patterns.splice(Math.ceil(patterns.length / 2))
        if (part === 'stdlib') return `export default ${JSON.stringify(rest)}`
        return `
          import rest from './emacs-lisp.mjs?stdlib'
          const grammar = ${JSON.stringify(grammar)}
          grammar.repository.stdlib.patterns.push(...rest)
          export default [Object.freeze(grammar)]
        `
      }
      if (!file.includes('/@mermaid-js/parser/dist/chunks/mermaid-parser.core/')) return
      const code = await readFile(file, 'utf8')
      const boundary = code.indexOf('// src/language/generated/ast.ts')
      if (boundary < 0) return code

      // Mermaid ships the Langium runtime and its diagram definitions in
      // one file. Derive the runtime exports from its top-level declarations
      // so renamed symbols stay linked and unused ones still tree-shake.
      const runtime = code.slice(0, boundary)
      const names = new Set<string>()
      for (const node of this.parse(runtime).body) {
        if (node.type === 'FunctionDeclaration' && node.id) names.add(node.id.name)
        if (node.type === 'VariableDeclaration') {
          for (const { id } of node.declarations) {
            if (id.type === 'Identifier') names.add(id.name)
          }
        }
      }
      const bindings = [...names].join(',')
      if (part === 'langium') return `${runtime}\nexport { ${bindings} }`
      return `import { ${bindings} } from './${basename(file)}?langium'\n${code.slice(boundary)}`
    },
  }
}
