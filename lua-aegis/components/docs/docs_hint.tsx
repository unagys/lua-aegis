'use client'

// - inline hint card, theme-aware. the surface is a soft tint of the severity hue mixed into the    - \\
// - page --surface, so it reads as a tinted card in BOTH light and dark. text stays on --foreground  - \\
// - so it inverts with the theme — the old hardcoded-dark surfaces left dark text on a dark card in   - \\
// - light mode (unreadable). 'use client' required: @solar-icons/react touches createContext at load. - \\
import { InfoCircle,
         DangerTriangle,
         CheckCircle,
         DangerCircle }   from '@solar-icons/react'
import { cn }             from '@/lib/utils'

type variant = 'info' | 'success' | 'warning' | 'danger'

interface hint_style {
  bg    : string
  border: string
  Icon  : React.ComponentType<{ size?: number; color?: string; weight?: 'Bold' | 'Linear' }>
  token : string
}

// - severity → HeroUI theme token (--accent is overridden to emerald inside .docs-root). info maps to - \\
// - --accent to match DocsCallout. tint % kept low so the card stays a soft surface, not a vivid alert. - \\
// - warning carries a touch more tint because amber reads lighter against a pale surface.               - \\
const __styles: Record<variant, hint_style> = {
  info: {
    bg    : 'bg-[color-mix(in_oklab,var(--accent)_7%,var(--surface))]',
    border: 'border-[color-mix(in_oklab,var(--accent)_22%,var(--surface))]',
    Icon  : InfoCircle,
    token : 'var(--accent)',
  },
  success: {
    bg    : 'bg-[color-mix(in_oklab,var(--success)_8%,var(--surface))]',
    border: 'border-[color-mix(in_oklab,var(--success)_22%,var(--surface))]',
    Icon  : CheckCircle,
    token : 'var(--success)',
  },
  warning: {
    bg    : 'bg-[color-mix(in_oklab,var(--warning)_10%,var(--surface))]',
    border: 'border-[color-mix(in_oklab,var(--warning)_26%,var(--surface))]',
    Icon  : DangerTriangle,
    token : 'var(--warning)',
  },
  danger: {
    bg    : 'bg-[color-mix(in_oklab,var(--danger)_8%,var(--surface))]',
    border: 'border-[color-mix(in_oklab,var(--danger)_24%,var(--surface))]',
    Icon  : DangerCircle,
    token : 'var(--danger)',
  },
}

interface props {
  variant ?: variant
  title   ?: string
  children : React.ReactNode
}

/**
 * @description Theme-aware hint card with iOS-style large rounded corners. The surface is a soft tint
 *              of the severity hue over the page surface, so the card reads in both light and dark. The
 *              icon sits inline beside the title only — body text spans the full width below for a clean,
 *              flush-left reading column.
 * @param variant info | success | warning | danger
 * @param title   optional heading line beside the icon
 * @returns       JSX element
 */
export function DocsHint({ variant = 'info', title, children }: props) {

  const style = __styles[variant]
  const Icon  = style.Icon

  return (
    <aside
      className={cn(
        'my-5 border rounded-2xl px-5 py-4 text-[14px] leading-[1.7] text-foreground/85',
        style.bg,
        style.border,
      )}
    >
      {title && (
        <p className="mb-1.5 flex items-center gap-2 font-medium text-foreground">
          <Icon size={16} color={style.token} weight="Bold" />
          <span>{title}</span>
        </p>
      )}
      <div className="space-y-2 [&_p]:m-0 [&_p]:text-[14px] [&_p]:leading-[1.7] [&_p]:text-foreground/85">
        {children}
      </div>
    </aside>
  )
}
