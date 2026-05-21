'use client'

// - heroui v3 select - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/select
 *
 *   import { Select, ListBoxItem } from '@hui-component/select'
 *
 *   <Select>
 *     <Select.Trigger>
 *       <Select.Value placeholder="Pick one..." />
 *       <Select.Indicator />
 *     </Select.Trigger>
 *     <Select.Popover>
 *       <ListBoxItem id="apple">Apple</ListBoxItem>
 *       <ListBoxItem id="banana">Banana</ListBoxItem>
 *       <ListBoxItem id="cherry">Cherry</ListBoxItem>
 *     </Select.Popover>
 *   </Select>
 *
 *   variant:   'outlined' | 'filled' | 'plain'
 *   fullWidth? — expand to container width
 *   selectionMode: 'single' | 'multiple'
 *
 *   controlled:
 *     selectedKey / selectedKeys — controlled selection
 *     onSelectionChange          — callback
 */

// !!! RE-EXPORTS !!! \\

export { Select }             from '@heroui/react'
export { ListBox }            from '@heroui/react'
export { ListBoxItem }        from '@heroui/react'
export { ListBoxSection }     from '@heroui/react'
export { selectVariants }     from '@heroui/react'
export type { SelectVariants } from '@heroui/react'

export type {
  SelectProps,
  SelectRootProps,
  SelectTriggerProps,
  SelectValueProps,
  SelectIndicatorProps,
  SelectPopoverProps,
} from '@heroui/react'
