'use client'

// - heroui v3 chip - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/chip
 *
 *   import { Chip } from '@hui-component/chip'
 *
 *   <Chip>Tag</Chip>
 *   <Chip color="primary">Primary</Chip>
 *   <Chip variant="subtle" color="success">Active</Chip>
 *   <Chip variant="outline" color="danger" size="sm">Banned</Chip>
 *
 *   color:   'default' | 'primary' | 'secondary' | 'success' | 'warning' | 'danger'
 *   variant: 'solid' | 'subtle' | 'outline'
 *   size:    'sm' | 'md' | 'lg'
 */

// !!! RE-EXPORTS !!! \\

export { Chip }            from '@heroui/react'
export { chipVariants }    from '@heroui/react'
export type { ChipVariants } from '@heroui/react'

export type {
  ChipProps,
  ChipRootProps,
  ChipLabelProps,
} from '@heroui/react'
