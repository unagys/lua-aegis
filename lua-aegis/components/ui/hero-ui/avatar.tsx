'use client'

// - heroui v3 avatar - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/avatar
 *
 * [1] simple — image with auto fallback
 *
 *   import { Avatar } from '@hui-component/avatar'
 *
 *   <Avatar>
 *     <Avatar.Image src="/photo.jpg" alt="username" />
 *     <Avatar.Fallback>JD</Avatar.Fallback>
 *   </Avatar>
 *
 *   variant: 'rounded' | 'square' | 'circle'
 *   size:    'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl'
 *   color:   'default' | 'primary' | 'secondary' | 'success' | 'warning' | 'danger'
 *
 *
 * [2] with color fallback
 *
 *   <Avatar size="sm" variant="square">
 *     <Avatar.Image src={url} alt={name} />
 *     <Avatar.Fallback color="primary">{name[0]}</Avatar.Fallback>
 *   </Avatar>
 */

// !!! RE-EXPORTS !!! \\

export { Avatar }           from '@heroui/react'
export { avatarVariants }   from '@heroui/react'
export type { AvatarVariants } from '@heroui/react'

export type {
  AvatarProps,
  AvatarRootProps,
  AvatarImageProps,
  AvatarFallbackProps,
} from '@heroui/react'
