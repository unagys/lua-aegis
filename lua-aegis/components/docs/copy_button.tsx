'use client'

// - small client island sitting on top of statically-rendered Shiki code blocks. clipboard.writeText  - \\
// - with a graceful execCommand fallback for older browsers (matches the pattern used elsewhere in     - \\
// - the dashboard).                                                                                    - \\
import { useState }      from 'react'
import { Copy,
         CheckCircle }   from '@solar-icons/react'
import { cn }            from '@/lib/utils'

export function CopyButton({ text, className, variant = 'light' }: { text: string; className?: string; variant?: 'light' | 'dark' }) {

  const [copied, set_copied] = useState(false)

  const copy = () => {
    const after = () => {
      set_copied(true)
      setTimeout(() => set_copied(false), 1400)
    }
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(after).catch(() => {})
      return
    }
    const el = document.createElement('textarea')
    el.value = text
    el.style.position = 'fixed'
    el.style.opacity  = '0'
    document.body.appendChild(el)
    el.select()
    try { document.execCommand('copy'); after() } catch {}
    document.body.removeChild(el)
  }

  return (
    <button
      type      ="button"
      onClick   ={copy}
      aria-label={copied ? 'Copied' : 'Copy code'}
      className ={cn(
        'inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors',
        variant === 'dark'
          ? 'text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200'
          : 'text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900',
        className,
      )}
    >
      {copied
        ? <CheckCircle size={13} color="currentColor" weight="Bold" />
        : <Copy        size={13} color="currentColor" weight="Linear" />}
    </button>
  )
}
