'use client'

// - heroui v3 popover - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/popover
 *
 *   import { Popover } from '@hui-component/popover'
 *
 *   <Popover>
 *     <Popover.Trigger>
 *       <button>Open popover</button>
 *     </Popover.Trigger>
 *     <Popover.Content>
 *       <Popover.Dialog>
 *         <Popover.Heading>Heading</Popover.Heading>
 *         content here
 *       </Popover.Dialog>
 *     </Popover.Content>
 *   </Popover>
 *
 *   with arrow:
 *   <Popover>
 *     <Popover.Trigger><button>Open</button></Popover.Trigger>
 *     <Popover.Content>
 *       <Popover.Arrow />
 *       <Popover.Dialog>content</Popover.Dialog>
 *     </Popover.Content>
 *   </Popover>
 *
 *   Popover.Content props:
 *     placement? — 'top' | 'bottom' | 'left' | 'right' (and cross-axis variants)
 */

// !!! RE-EXPORTS !!! \\

export { Popover }          from '@heroui/react'
export { popoverVariants }  from '@heroui/react'
export type { PopoverVariants } from '@heroui/react'

export type {
  PopoverProps,
  PopoverRootProps,
  PopoverTriggerProps,
  PopoverDialogProps,
  PopoverArrowProps,
  PopoverContentProps,
  PopoverHeadingProps,
} from '@heroui/react'
