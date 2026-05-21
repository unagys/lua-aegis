'use client'

// - heroui v3 alert - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/alert
 *
 * [1] simple — flat prop
 *
 *   import { Alert } from '@hui-component/alert'
 *
 *   <Alert status="info">Something happened</Alert>
 *   <Alert status="success">Saved successfully</Alert>
 *   <Alert status="warning">Check your input</Alert>
 *   <Alert status="error">Something went wrong</Alert>
 *
 *   status: 'info' | 'success' | 'warning' | 'error'
 *
 *
 * [2] compound — custom layout
 *
 *   <Alert status="error">
 *     <Alert.Indicator />
 *     <Alert.Content>
 *       <Alert.Title>Error title</Alert.Title>
 *       <Alert.Description>Detailed description here</Alert.Description>
 *     </Alert.Content>
 *   </Alert>
 */

// !!! RE-EXPORTS !!! \\

export { Alert }          from '@heroui/react'
export { alertVariants }  from '@heroui/react'

export type {
  AlertProps,
  AlertRootProps,
  AlertIndicatorProps,
  AlertContentProps,
  AlertTitleProps,
  AlertDescriptionProps,
} from '@heroui/react'
