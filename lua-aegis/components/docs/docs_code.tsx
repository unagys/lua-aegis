// - server component: Vercel-style code fence — subtle elevated surface, hairline border, brand-     - \\
// - aware language icon (TypeScript, Python, Lua, Bash, etc.) in the label row. shiki tokenises at  - \\
// - build time. icons live in docs_lang_icons.tsx so this file stays focused on layout + tokens.    - \\
import { codeToTokens,
         type BundledLanguage,
         type ThemedToken } from 'shiki'
import { CopyButton }       from './copy_button'
import { LangIcon }         from './docs_lang_icons'

interface props {
  code   : string
  lang  ?: BundledLanguage
  label ?: string
}

const __terminal_langs = new Set<string>(['bash', 'sh', 'shell', 'zsh', 'console', 'ps', 'powershell'])

const __label_map: Record<string, string> = {
  ts  : 'typescript',
  tsx : 'tsx',
  js  : 'javascript',
  jsx : 'jsx',
  json: 'json',
  lua : 'lua',
  http: 'http',
  md  : 'markdown',
  mdx : 'mdx',
  yaml: 'yaml',
  yml : 'yaml',
  py  : 'python',
  go  : 'go',
  css : 'css',
  html: 'html',
}

export async function DocsCode({ code, lang = 'ts', label }: props) {
  'use cache'

  // - shiki tokenises deterministically per (code, theme). caching keeps the build's static  - \\
  // - prerender from tripping on Date.now() inside shiki's engine (Cache Components).         - \\
  const { tokens } = await codeToTokens(code, {
    lang,
    theme: 'github-dark-default',
  })

  const is_terminal   = __terminal_langs.has(lang)
  const display_label = label ?? (is_terminal ? 'terminal' : __label_map[lang] ?? lang)

  return (
    <div className="docs-code-fence my-6 overflow-hidden rounded-lg border border-foreground/10 bg-[oklch(0.18_0_0)]">

      {/* LABEL ROW — brand icon + mono label on the left, copy on the right, hairline divider below */}
      <div className="flex h-9 items-center justify-between border-b border-foreground/10 pl-3.5 pr-2">
        <div className="flex items-center gap-2 text-zinc-400">
          <LangIcon lang={lang} size={13} />
          <span className="font-mono text-[12px] tracking-tight">
            {display_label}
          </span>
        </div>
        <CopyButton text={code} variant="dark" />
      </div>

      {/* CODE — transparent inside the fence; surface fill comes from the parent. */}
      <pre className="docs-code-pre overflow-x-auto px-4 py-3.5 font-mono text-[12.75px] leading-[1.65] text-zinc-200">
        <code className="bg-transparent! p-0!">
          {tokens.map((line: ThemedToken[], i: number) => (
            <span key={i} className="block bg-transparent!">
              {line.length === 0 ? ' ' : line.map((tok, j) => (
                <span key={j} className="bg-transparent!" style={{ color: tok.color }}>{tok.content}</span>
              ))}
            </span>
          ))}
        </code>
      </pre>
    </div>
  )
}
