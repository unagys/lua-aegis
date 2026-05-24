'use client'

// - inline annotation block. variants kept narrow: info / tip / warn. theme-aware: border-left uses - \\
// - HeroUI status colors, background sits on the muted surface so it reads softly in both modes.   - \\
import { InfoCircle,
         CheckCircle,
         DangerTriangle } from '@solar-icons/react'
import { cn }             from '@/lib/utils'

type variant = 'info' | 'tip' | 'warn'

const __styles: Record<variant, { border: string; icon: React.ReactNode }> = {
  info: {
    border: 'border-l-accent',
    icon  : <InfoCircle    size={15} color="var(--accent)"  weight="Bold" />,
  },
  tip: {
    border: 'border-l-success',
    icon  : <CheckCircle   size={15} color="var(--success)" weight="Bold" />,
  },
  warn: {
    border: 'border-l-warning',
    icon  : <DangerTriangle size={15} color="var(--warning)" weight="Bold" />,
  },
}

export function DocsCallout({
  variant = 'info',
  title,
  children,
}: {
  variant?: variant
  title  ?: string
  children: React.ReactNode
}) {
  const style = __styles[variant]
  return (
    <aside className={cn(
      'my-5 flex gap-3 border-l-2 rounded-r-md bg-default/50 px-4 py-3.5 text-foreground/80',
      style.border,
    )}>
      <span className="mt-0.5 shrink-0">{style.icon}</span>
      <div className="text-[13.5px] leading-[1.7]">
        {title && <p className="font-semibold mb-1 text-foreground">{title}</p>}
        <div>{children}</div>
      </div>
    </aside>
  )
}
