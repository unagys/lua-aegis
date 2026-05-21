'use client'

// - heroui v3 toast — provider + imperative api - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/toast
 *
 * [1] provider — add once in root layout
 *
 *   import { ToastProvider } from '@hui-component/toast'
 *
 *   <ToastProvider />
 *
 * [2] imperative toast calls
 *
 *   import { toast } from '@hui-component/toast'
 *
 *   toast.success('Copied to clipboard')
 *   toast.danger('Something went wrong')
 *   toast('Plain message')
 */

// !!! RE-EXPORTS !!! \\

export { toast }         from '@heroui/react'
export { toastQueue }    from '@heroui/react'
export { ToastProvider } from '@heroui/react'
export type { ToastProps } from '@heroui/react'
