'use client'

// - heroui v3 scroll-shadow - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/scroll-shadow
 *
 *   import { ScrollShadow } from '@hui-component/scroll-shadow'
 *
 *   <ScrollShadow className="max-h-[240px]">
 *     {long scrollable content}
 *   </ScrollShadow>
 *
 *   visibility?  — 'auto' (default) | 'top' | 'bottom' | 'both' | 'none'
 *   orientation? — 'vertical' (default) | 'horizontal'
 *   size?        — shadow size in px
 *   offset?      — px from the edge before the shadow appears
 *   hideScrollBar? / isEnabled?
 */

// !!! RE-EXPORTS !!! \\

export { ScrollShadow }           from '@heroui/react'
export type { ScrollShadowProps } from '@heroui/react'
