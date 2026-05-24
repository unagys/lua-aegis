'use client'

// - placeholder rectangle for screenshots we haven't taken yet. soft border + dashed inner ring +    - \\
// - the intended caption inside, so the page reads correctly before real screenshots land. swap with  - \\
// - <Image /> when the file exists in public/docs/.                                                     - \\
import { Camera } from '@solar-icons/react'

interface props {
  caption    : string
  /** - ~aspect ratio for the placeholder: "16/9" (default) | "4/3" | "1/1" | "21/9" - */
  aspect    ?: string
  /** - hint shown above the caption like "screenshot · dashboard /keys" - */
  hint      ?: string
}

export function DocsImagePlaceholder({ caption, aspect = '16/9', hint }: props) {
  return (
    <figure className="my-5 overflow-hidden rounded-lg border border-separator bg-default/40">
      <div
        className="relative flex items-center justify-center"
        style    ={{ aspectRatio: aspect }}
      >
        <div className="relative flex flex-col items-center gap-2 px-6 text-center">
          <Camera size={20} color="currentColor" weight="Linear" className="text-muted" />
          {hint && (
            <p className="text-[11px] font-medium text-muted">
              {hint}
            </p>
          )}
          <p className="max-w-md text-[13px] text-muted leading-relaxed">
            {caption}
          </p>
        </div>
      </div>
    </figure>
  )
}
