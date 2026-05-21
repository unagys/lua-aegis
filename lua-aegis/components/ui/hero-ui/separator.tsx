'use client'

// - heroui v3 separator - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/separator
 *
 *   import { Separator } from '@hui-component/separator'
 *
 *   <Separator />
 *   <Separator orientation="vertical" />
 *   <Separator variant="dashed" />
 *
 *   orientation: 'horizontal' | 'vertical'
 *   variant:     'solid' | 'dashed' | 'dotted'
 */

// !!! RE-EXPORTS !!! \\

export { Separator }           from '@heroui/react'
export { separatorVariants }   from '@heroui/react'
export type { SeparatorVariants } from '@heroui/react'

export type {
  SeparatorProps,
  SeparatorRootProps,
} from '@heroui/react'
