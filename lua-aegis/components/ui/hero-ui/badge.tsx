'use client'

// - heroui v3 badge - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/badge
 *
 * [1] standalone badge label
 *
 *   import { Badge } from '@hui-component/badge'
 *
 *   <Badge color="danger">3</Badge>
 *   <Badge variant="solid" color="success">New</Badge>
 *
 *   color:   'default' | 'primary' | 'secondary' | 'success' | 'warning' | 'danger'
 *   variant: 'solid' | 'subtle' | 'outline'
 *   size:    'sm' | 'md' | 'lg'
 *
 *
 * [2] badge anchored to another element
 *
 *   <Badge.Anchor>
 *     <MyAvatarOrIcon />
 *     <Badge.Label color="danger" placement="top-right">5</Badge.Label>
 *   </Badge.Anchor>
 *
 *   placement: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left'
 */

// !!! RE-EXPORTS !!! \\

export { Badge }           from '@heroui/react'
export { badgeVariants }   from '@heroui/react'
export type { BadgeVariants } from '@heroui/react'

export type {
  BadgeProps,
  BadgeRootProps,
  BadgeLabelProps,
  BadgeAnchorProps,
} from '@heroui/react'
