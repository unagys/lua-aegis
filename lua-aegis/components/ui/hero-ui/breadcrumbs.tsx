'use client'

// - heroui v3 breadcrumbs - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/breadcrumbs
 *
 *   import { Breadcrumbs } from '@hui-component/breadcrumbs'
 *
 *   <Breadcrumbs>
 *     <Breadcrumbs.Item href="/">Home</Breadcrumbs.Item>
 *     <Breadcrumbs.Item href="/settings">Settings</Breadcrumbs.Item>
 *     <Breadcrumbs.Item>Profile</Breadcrumbs.Item>
 *   </Breadcrumbs>
 *
 *   separator? — custom separator node (default '/')
 */

// !!! RE-EXPORTS !!! \\

export { Breadcrumbs }           from '@heroui/react'
export { breadcrumbsVariants }   from '@heroui/react'
export type { BreadcrumbsVariants } from '@heroui/react'

export type {
  BreadcrumbsProps,
  BreadcrumbsRootProps,
  BreadcrumbsItemProps,
} from '@heroui/react'
