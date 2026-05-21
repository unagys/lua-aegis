'use client'

// - heroui v3 dropdown - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/dropdown
 *
 *   import { Dropdown } from '@hui-component/dropdown'
 *   import { Label }    from '@hui-component/dropdown'
 *
 *   <Dropdown>
 *     <Button aria-label="Menu" variant="secondary">Actions</Button>
 *     <Dropdown.Popover>
 *       <Dropdown.Menu onAction={(key) => console.log(key)}>
 *         <Dropdown.Item id="edit"   textValue="Edit">  <Label>Edit</Label>  </Dropdown.Item>
 *         <Dropdown.Item id="delete" textValue="Delete" variant="danger"><Label>Delete</Label></Dropdown.Item>
 *       </Dropdown.Menu>
 *     </Dropdown.Popover>
 *   </Dropdown>
 *
 *   Dropdown.Item variant: 'default' | 'danger' | 'warning' | 'success'
 *   Dropdown.Popover placement: 'bottom' | 'bottom start' | 'bottom end' | 'top' | 'top start' | 'top end'
 *
 * with section separator:
 *
 *   <Dropdown.Menu>
 *     <Dropdown.Item id="edit" textValue="Edit"><Label>Edit</Label></Dropdown.Item>
 *     <Dropdown.Section>
 *       <Dropdown.Item id="delete" textValue="Delete" variant="danger"><Label>Delete</Label></Dropdown.Item>
 *     </Dropdown.Section>
 *   </Dropdown.Menu>
 */

// !!! RE-EXPORTS !!! \\

export { Dropdown }          from '@heroui/react'
export { dropdownVariants }  from '@heroui/react'
export { Label }             from '@heroui/react'
export type { DropdownVariants } from '@heroui/react'

export type {
  DropdownProps,
  DropdownRootProps,
  DropdownTriggerProps,
  DropdownPopoverProps,
  DropdownMenuProps,
  DropdownSectionProps,
  DropdownItemProps,
  DropdownItemIndicatorProps,
} from '@heroui/react'
