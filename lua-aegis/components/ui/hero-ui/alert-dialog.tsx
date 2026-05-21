'use client'

// - heroui v3 alert-dialog - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/alert-dialog
 *
 * [1] uncontrolled — Button as trigger
 *
 *   import { AlertDialog, Button } from '@hui-component/alert-dialog'
 *
 *   <AlertDialog>
 *     <Button variant="danger">Delete</Button>
 *     <AlertDialog.Backdrop>
 *       <AlertDialog.Container size="xs">
 *         <AlertDialog.Dialog>
 *           <AlertDialog.CloseTrigger />
 *           <AlertDialog.Header>
 *             <AlertDialog.Icon className="bg-danger/10 text-danger">
 *               <MyIcon className="size-5" />
 *             </AlertDialog.Icon>
 *             <AlertDialog.Heading>Delete item?</AlertDialog.Heading>
 *           </AlertDialog.Header>
 *           <AlertDialog.Body>
 *             This action cannot be undone.
 *           </AlertDialog.Body>
 *           <AlertDialog.Footer>
 *             <Button slot="close" variant="secondary">Cancel</Button>
 *             <Button slot="close" variant="danger">Delete</Button>
 *           </AlertDialog.Footer>
 *         </AlertDialog.Dialog>
 *       </AlertDialog.Container>
 *     </AlertDialog.Backdrop>
 *   </AlertDialog>
 *
 *   AlertDialog.Icon className patterns:
 *     'bg-danger/10 text-danger'
 *     'bg-warning/10 text-warning'
 *     'bg-success/10 text-success'
 *     'bg-default text-foreground'
 *
 *
 * [2] controlled — programmatic open/close
 *
 *   import { AlertDialog, Button, useOverlayState } from '@hui-component/alert-dialog'
 *
 *   const state = useOverlayState()
 *
 *   <button onClick={state.open}>Trigger</button>
 *
 *   <AlertDialog state={state}>
 *     <AlertDialog.Backdrop>
 *       <AlertDialog.Container size="xs">
 *         <AlertDialog.Dialog>
 *           ...same structure...
 *         </AlertDialog.Dialog>
 *       </AlertDialog.Container>
 *     </AlertDialog.Backdrop>
 *   </AlertDialog>
 */

// !!! RE-EXPORTS !!! \\

export { AlertDialog }           from '@heroui/react'
export { Button }                from '@heroui/react'
export { alertDialogVariants }   from '@heroui/react'
export type { AlertDialogVariants } from '@heroui/react'

export { useOverlayState }                               from '@heroui/react'
export type { UseOverlayStateReturn, UseOverlayStateProps } from '@heroui/react'

export type {
  AlertDialogProps,
  AlertDialogRootProps,
  AlertDialogTriggerProps,
  AlertDialogBackdropProps,
  AlertDialogContainerProps,
  AlertDialogDialogProps,
  AlertDialogHeaderProps,
  AlertDialogHeadingProps,
  AlertDialogBodyProps,
  AlertDialogFooterProps,
  AlertDialogIconProps,
  AlertDialogCloseTriggerProps,
} from '@heroui/react'
