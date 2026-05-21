'use client'

// - heroui v3 spinner - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/spinner
 *
 *   import { Spinner } from '@hui-component/spinner'
 *
 *   <Spinner />
 *   <Spinner size="sm" />
 *   <Spinner size="lg" color="primary" />
 *
 *   size:  'sm' | 'md' | 'lg'
 *   color: 'default' | 'primary' | 'secondary' | 'success' | 'warning' | 'danger'
 */

// !!! RE-EXPORTS !!! \\

export { Spinner }           from '@heroui/react'
export { spinnerVariants }   from '@heroui/react'
export type { SpinnerVariants } from '@heroui/react'

export type {
  SpinnerProps,
  SpinnerRootProps,
} from '@heroui/react'
