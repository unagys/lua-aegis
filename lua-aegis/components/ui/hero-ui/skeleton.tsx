'use client'

// - heroui v3 skeleton - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/skeleton
 *
 *   import { Skeleton } from '@hui-component/skeleton'
 *
 *   <Skeleton className="h-4 w-32 rounded" />
 *   <Skeleton className="h-10 w-full rounded-xl" />
 *   <Skeleton animationType="wave" className="h-8 w-24" />
 *
 *   animationType: 'pulse' | 'wave'  (default 'pulse')
 *   — size/shape fully controlled via className
 */

// !!! RE-EXPORTS !!! \\

export { Skeleton }           from '@heroui/react'
export { skeletonVariants }   from '@heroui/react'
export type { SkeletonVariants } from '@heroui/react'

export type {
  SkeletonProps,
  SkeletonRootProps,
} from '@heroui/react'
