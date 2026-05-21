'use client'

// - heroui v3 drawer - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/drawer
 *
 * [1] uncontrolled — Button as trigger (no state needed)
 *
 *   import { Drawer, Button } from '@hui-component/drawer'
 *
 *   <Drawer>
 *     <Button variant="secondary">Open Drawer</Button>
 *     <Drawer.Backdrop>
 *       <Drawer.Content placement="right">
 *         <Drawer.Handle />
 *         <Drawer.Dialog>
 *           <Drawer.CloseTrigger />
 *           <Drawer.Header>
 *             <Drawer.Heading>Title</Drawer.Heading>
 *           </Drawer.Header>
 *           <Drawer.Body>content here</Drawer.Body>
 *           <Drawer.Footer>
 *             <Button slot="close" variant="secondary">Cancel</Button>
 *             <Button slot="close">Confirm</Button>
 *           </Drawer.Footer>
 *         </Drawer.Dialog>
 *       </Drawer.Content>
 *     </Drawer.Backdrop>
 *   </Drawer>
 *
 *   placement: 'left' | 'right' | 'top' | 'bottom'
 *
 *
 * [2] controlled — programmatic open/close
 *
 *   import { Drawer, Button, useOverlayState } from '@hui-component/drawer'
 *
 *   const state = useOverlayState()
 *
 *   <button onClick={state.open}>Open</button>
 *
 *   <Drawer state={state}>
 *     <Drawer.Backdrop>
 *       <Drawer.Content placement="right">
 *         <Drawer.Dialog>
 *           <Drawer.CloseTrigger />
 *           <Drawer.Header>
 *             <Drawer.Heading>Title</Drawer.Heading>
 *           </Drawer.Header>
 *           <Drawer.Body>content</Drawer.Body>
 *           <Drawer.Footer>
 *             <Button slot="close" variant="secondary">Cancel</Button>
 *           </Drawer.Footer>
 *         </Drawer.Dialog>
 *       </Drawer.Content>
 *     </Drawer.Backdrop>
 *   </Drawer>
 *
 *   Drawer.Handle — swipe handle (shown on mobile/touch)
 */

// !!! RE-EXPORTS !!! \\

export { Drawer }           from '@heroui/react'
export { Button }           from '@heroui/react'
export { drawerVariants }   from '@heroui/react'
export type { DrawerVariants } from '@heroui/react'

export { useOverlayState }                               from '@heroui/react'
export type { UseOverlayStateReturn, UseOverlayStateProps } from '@heroui/react'

export type {
  DrawerProps,
  DrawerRootProps,
  DrawerTriggerProps,
  DrawerBackdropProps,
  DrawerContentProps,
  DrawerDialogProps,
  DrawerHeaderProps,
  DrawerHeadingProps,
  DrawerBodyProps,
  DrawerFooterProps,
  DrawerHandleProps,
  DrawerCloseTriggerProps,
} from '@heroui/react'
