'use client'

// - iOS-style hint card: solid (non-transparent) dark surface keyed to severity, large rounded     - \\
// - corners, icon inline with the title only. four severities.                                     - \\
// - 'use client' boundary required because @solar-icons/react touches createContext at module load. - \\
import { InfoCircle,
         DangerTriangle,
         CheckCircle,
         DangerCircle }   from '@solar-icons/react'
import { cn }             from '@/lib/utils'

type variant = 'info' | 'success' | 'warning' | 'danger'

interface hint_style {
  bg     : string
  border : string
  Icon   : React.ComponentType<{ size?: number; color?: string; weight?: 'Bold' | 'Linear' }>
}

// - solid surfaces keyed to severity hue (no alpha, no color-mix). chroma kept low so the card     - \\
// - reads as "a tinted dark surface" rather than a vivid alert. matching border ~2 steps lighter.   - \\
const __styles: Record<variant, hint_style> = {
  info: {
    bg     : 'bg-[oklch(0.22_0.04_250)]',
    border : 'border-[oklch(0.30_0.06_250)]',
    Icon   : InfoCircle,
  },
  success: {
    bg     : 'bg-[oklch(0.22_0.05_150)]',
    border : 'border-[oklch(0.30_0.07_150)]',
    Icon   : CheckCircle,
  },
  warning: {
    bg     : 'bg-[oklch(0.23_0.05_75)]',
    border : 'border-[oklch(0.32_0.07_75)]',
    Icon   : DangerTriangle,
  },
  danger: {
    bg     : 'bg-[oklch(0.22_0.06_25)]',
    border : 'border-[oklch(0.32_0.09_25)]',
    Icon   : DangerCircle,
  },
}

const __icon_color: Record<variant, string> = {
  info   : 'oklch(0.78 0.16 250)',
  success: 'oklch(0.78 0.17 150)',
  warning: 'oklch(0.80 0.18 75)',
  danger : 'oklch(0.72 0.22 25)',
}

interface props {
  variant ?: variant
  title   ?: string
  children : React.ReactNode
}

/**
 * @description Solid (non-transparent) hint card with iOS-style large rounded corners. The icon sits
 *              inline beside the title only — body text spans the full width below for a clean,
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
          <Icon size={16} color={__icon_color[variant]} weight="Bold" />
          <span>{title}</span>
        </p>
      )}
      <div className="space-y-2 [&_p]:m-0 [&_p]:text-[14px] [&_p]:leading-[1.7] [&_p]:text-foreground/85">
        {children}
      </div>
    </aside>
  )
}
