// - server component: shiki tokenises the code at build time. dark chrome regardless of theme,    - \\
// - with refined typography (Geist Mono via .docs-root font-family override), elevated shadow, and  - \\
// - a soft accent dot in the header.                                                                 - \\
import { codeToTokens,
         type BundledLanguage,
         type ThemedToken } from 'shiki'
import { CopyButton }       from './copy_button'

interface props {
  code   : string
  lang  ?: BundledLanguage     // - shiki language id: 'ts' | 'tsx' | 'bash' | 'lua' | 'json' | 'http' ... - \\
  label ?: string              // - shown in the chrome bar above the code (e.g. file name or HTTP verb) - \\
}

export async function DocsCode({ code, lang = 'ts', label }: props) {

  const { tokens } = await codeToTokens(code, {
    lang,
    theme: 'github-dark-default',
  })

  return (
    <figure className="docs-code-block my-6 overflow-hidden rounded-xl bg-[#0b0b0e] ring-1 ring-white/[0.06]">
      <header className="docs-code-header flex h-10 items-center justify-between border-b border-white/[0.06] px-3.5">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-emerald-500/80 shadow-[0_0_6px_rgba(16,185,129,0.4)]" aria-hidden="true" />
          <span className="text-[12px] text-zinc-400 tracking-[-0.005em]">
            {label ?? lang}
          </span>
        </div>
        <CopyButton text={code} variant="dark" />
      </header>
      <pre className="overflow-x-auto px-4 py-4 text-[13px] leading-[1.7] text-zinc-200">
        <code>
          {tokens.map((line: ThemedToken[], i: number) => (
            <span key={i} className="block">
              {line.length === 0 ? ' ' : line.map((tok, j) => (
                <span key={j} style={{ color: tok.color }}>{tok.content}</span>
              ))}
            </span>
          ))}
        </code>
      </pre>
    </figure>
  )
}
