'use client'

// - heroui v3 button + button-group - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/button
 *
 * [1] basic button
 *
 *   import { Button } from '@hui-component/button'
 *
 *   <Button>Click me</Button>
 *   <Button variant="secondary">Secondary</Button>
 *   <Button variant="danger" size="sm">Delete</Button>
 *   <Button isDisabled>Disabled</Button>
 *   <Button isIconOnly><MyIcon /></Button>
 *
 *   variant: 'primary' | 'secondary' | 'tertiary' | 'danger' | 'danger-soft' | 'ghost' | 'outline'
 *   size:    'sm' | 'md' | 'lg'
 *
 *
 * [2] slot="close" — auto-closes parent modal/drawer/alert-dialog
 *
 *   <Button slot="close" variant="secondary">Cancel</Button>
 *   <Button slot="close" variant="danger">Delete</Button>
 *
 *
 * [3] button group
 *
 *   import { Button, ButtonGroup } from '@hui-component/button'
 *
 *   <ButtonGroup>
 *     <Button>First</Button>
 *     <Button>Second</Button>
 *     <Button>Third</Button>
 *   </ButtonGroup>
 *
 *   ButtonGroup props:
 *     variant?    — applies to all children
 *     size?       — applies to all children
 *     isDisabled? — disables all children
 *     fullWidth?  — full width group
 *
 *
 * [4] loading button — shows spinner while is_pending is true
 *
 *   import { LoadingButton } from '@hui-component/button'
 *
 *   <LoadingButton is_pending={isSubmitting} onClick={handleSubmit}>
 *     Save changes
 *   </LoadingButton>
 *
 *   <LoadingButton is_pending={isDeleting} variant="danger">
 *     Delete
 *   </LoadingButton>
 *
 *   extra props (on top of all Button props):
 *     is_pending — controls the pending/spinner state
 *     children   — label shown next to the spinner
 */

import type { ReactNode }     from 'react'
import type { ButtonProps }   from '@heroui/react'

import { Button, Spinner }    from '@heroui/react'

// !!! LOADING BUTTON !!! \\

interface loading_button_props extends Omit<ButtonProps, 'isPending' | 'children'> {
  is_pending?: boolean
  children   : ReactNode
}

/**
 * @description button with built-in spinner shown while is_pending is true
 * @param {loading_button_props} props
 * @returns {JSX.Element}
 */
export function LoadingButton({
  is_pending = false,
  children,
  ...rest
}: loading_button_props) {
  return (
    <Button isPending={is_pending} {...rest}>
      {({ isPending }: { isPending: boolean }) => (
        <>
          {isPending ? <Spinner color="current" size="sm" /> : null}
          {children}
        </>
      )}
    </Button>
  )
}

// !!! RE-EXPORTS !!! \\

export { Button }              from '@heroui/react'
export { ButtonGroup }         from '@heroui/react'
export { buttonVariants }      from '@heroui/react'
export type { ButtonVariants } from '@heroui/react'

export type {
  ButtonProps,
  ButtonRootProps,
} from '@heroui/react'
