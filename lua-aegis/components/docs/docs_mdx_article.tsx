// - global wrapper applied to every .mdx page via mdx-components.tsx's `wrapper` slot. picks the    - \\
// - reading column width that matches vercel.com/docs (~800px) and exposes a stable id so DocsToc    - \\
// - can scope its heading scan to article content only.                                              - \\
// - Server component — no hooks, no client APIs. The MDX content children get their own client      - \\
// - boundaries from the inner DocsCode / DocsHint / Steps etc.                                       - \\
import type { ReactNode } from 'react'

export function DocsMdxArticle({ children }: { children: ReactNode }) {

  return (
    <article id="docs-article" className="min-w-0 flex-1 max-w-[640px]">
      {children}
    </article>
  )
}
