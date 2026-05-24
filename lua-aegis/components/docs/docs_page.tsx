// - max-width prose wrapper. theme tokens drive everything. set `bare` when the page lays out its - \\
// - own cards / grids and doesn't want auto-prose colors leaking into nested elements (landing).   - \\
import { cn } from '@/lib/utils'

interface props {
  children   : React.ReactNode
  className ?: string
  /** - skip the [&_p] / [&_a] / [&_code] prose styles so landing cards keep their own colors. - */
  bare      ?: boolean
}

export function DocsPage({ children, className, bare = false }: props) {
  return (
    <div className={cn(
      'min-w-0 flex-1 max-w-[720px]',
      !bare && [
        'docs-prose',
        '[&_p]:text-[15px] [&_p]:leading-[1.7] [&_p]:text-foreground/80',
        '[&_a]:text-accent [&_a]:underline [&_a]:underline-offset-[3px] [&_a]:decoration-accent/35 hover:[&_a]:decoration-accent',
        '[&_strong]:text-foreground [&_strong]:font-semibold',
        '[&_code:not([class*="line"])]:rounded [&_code:not([class*="line"])]:bg-default [&_code:not([class*="line"])]:px-[5px] [&_code:not([class*="line"])]:py-[2px] [&_code:not([class*="line"])]:text-[12.5px] [&_code:not([class*="line"])]:text-foreground [&_code:not([class*="line"])]:font-mono',
        '[&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-2 [&_ul]:text-[15px] [&_ul]:text-foreground/80 [&_ul]:my-4',
        '[&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:space-y-2 [&_ol]:text-[15px] [&_ol]:text-foreground/80 [&_ol]:my-4',
        '[&_li]:leading-[1.65] [&_li]:marker:text-muted',
        '[&_h3]:text-[17px] [&_h3]:font-semibold [&_h3]:text-foreground [&_h3]:mt-8 [&_h3]:mb-2 [&_h3]:tracking-[-0.01em]',
      ],
      className,
    )}>
      {children}
    </div>
  )
}
