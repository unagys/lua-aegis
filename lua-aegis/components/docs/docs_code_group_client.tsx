'use client'

// - tab switcher for <CodeGroup>. receives an array of pre-rendered Shiki bodies + tab metadata    - \\
// - from the server-side CodeGroup, owns the active-tab state, and renders the Vercel-style chrome - \\
// - (tab bar with lang icons + copy button on the right) keyed to the active tab.                   - \\
import { useState }     from 'react'
import { CopyButton }   from './copy_button'
import { LangIcon }     from './docs_lang_icons'
import { cn }           from '@/lib/utils'

export interface tab_data {
  title : string
  lang  : string
  code  : string             // raw source for the copy button
  body  : React.ReactNode    // pre-rendered <pre><code>…</code></pre> with Shiki tokens
}

export function CodeGroupSwitcher({ tabs }: { tabs: tab_data[] }) {

  const [active, set_active] = useState(0)
  if (tabs.length === 0) return null
  const current = tabs[active]

  return (
    <div className="docs-code-fence my-6 overflow-hidden rounded-lg border border-foreground/10 bg-[oklch(0.18_0_0)]">

      {/* TAB BAR — buttons on the left, copy on the right, hairline divider below */}
      <div className="flex h-10 items-stretch justify-between border-b border-foreground/10 pr-2">
        <div className="flex items-stretch overflow-x-auto scrollbar-hide">
          {tabs.map((t, i) => (
            <button
              key      ={i}
              type     ="button"
              onClick  ={() => set_active(i)}
              className={cn(
                'flex shrink-0 items-center gap-2 px-3.5 font-mono text-[12px] tracking-tight transition-colors border-b -mb-px',
                active === i
                  ? 'text-zinc-200 border-zinc-300'
                  : 'text-zinc-500 border-transparent hover:text-zinc-300',
              )}
            >
              <LangIcon lang={t.lang} size={13} />
              <span>{t.title}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center">
          <CopyButton text={current.code} variant="dark" />
        </div>
      </div>

      {/* BODY — render all tabs but hide inactive ones; preserves scroll position per tab */}
      {tabs.map((t, i) => (
        <div key={i} className={cn(active !== i && 'hidden')}>
          {t.body}
        </div>
      ))}
    </div>
  )
}
