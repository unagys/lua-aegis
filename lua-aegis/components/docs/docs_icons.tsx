// - Vercel-style line icons. inline SVG components, no dependency on @solar-icons/react. each icon - \\
// - is 16x16 by default with 1.5px stroke, rounded line caps, currentColor — matches the geist     - \\
// - aesthetic used across vercel.com/docs. used by mobile nav + section bar + actions popover.     - \\

interface icon_props {
  size     ?: number
  className?: string
}

function __svg_props(size = 16, className?: string) {
  return {
    viewBox        : '0 0 16 16',
    width          : size,
    height         : size,
    fill           : 'none' as const,
    stroke         : 'currentColor',
    strokeWidth    : 1.5,
    strokeLinecap  : 'round'  as const,
    strokeLinejoin : 'round'  as const,
    'aria-hidden'  : true,
    className,
  }
}

export function IconMenu({ size, className }: icon_props) {
  return (
    <svg {...__svg_props(size, className)}>
      <line x1="2" y1="4.5"  x2="14" y2="4.5"  />
      <line x1="2" y1="8"    x2="14" y2="8"    />
      <line x1="2" y1="11.5" x2="14" y2="11.5" />
    </svg>
  )
}

export function IconX({ size, className }: icon_props) {
  return (
    <svg {...__svg_props(size, className)}>
      <line x1="4"  y1="4"  x2="12" y2="12" />
      <line x1="12" y1="4"  x2="4"  y2="12" />
    </svg>
  )
}

export function IconChevronRight({ size, className }: icon_props) {
  return (
    <svg {...__svg_props(size, className)}>
      <polyline points="6 3 11 8 6 13" />
    </svg>
  )
}

export function IconChevronDown({ size, className }: icon_props) {
  return (
    <svg {...__svg_props(size, className)}>
      <polyline points="3 6 8 11 13 6" />
    </svg>
  )
}

export function IconFileText({ size, className }: icon_props) {
  return (
    <svg {...__svg_props(size, className)}>
      <path     d="M9 2H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6L9 2z" />
      <polyline points="9 2 9 6 13 6" />
      <line     x1="5.5" y1="9.5"  x2="10.5" y2="9.5"  />
      <line     x1="5.5" y1="11.5" x2="10.5" y2="11.5" />
    </svg>
  )
}

export function IconCopy({ size, className }: icon_props) {
  return (
    <svg {...__svg_props(size, className)}>
      <rect x="5" y="5" width="9" height="9" rx="1" />
      <path d="M11 5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h2" />
    </svg>
  )
}

export function IconCode({ size, className }: icon_props) {
  return (
    <svg {...__svg_props(size, className)}>
      <path     d="M9 2H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6L9 2z" />
      <polyline points="9 2 9 6 13 6" />
      <polyline points="7 9 6 10 7 11" />
      <polyline points="9 9 10 10 9 11" />
    </svg>
  )
}

export function IconChat({ size, className }: icon_props) {
  return (
    <svg {...__svg_props(size, className)}>
      <path d="M14 9a1 1 0 0 1-1 1H6l-3 3V4a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v5z" />
    </svg>
  )
}

export function IconCheck({ size, className }: icon_props) {
  return (
    <svg viewBox="0 0 16 16" width={size ?? 16} height={size ?? 16} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <polyline points="3 8 7 12 13 4" />
    </svg>
  )
}

export function IconSearch({ size, className }: icon_props) {
  return (
    <svg {...__svg_props(size, className)}>
      <circle cx="7"    cy="7"    r="4.5" />
      <line   x1="10.5" y1="10.5" x2="13.5" y2="13.5" />
    </svg>
  )
}
