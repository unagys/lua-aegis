'use client'

// - heroui v3 toggle-button + toggle-button-group - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/toggle-button
 *
 * [1] single toggle button
 *
 *   import { ToggleButton } from '@hui-component/toggle-button'
 *
 *   <ToggleButton>Bold</ToggleButton>
 *   <ToggleButton isIconOnly><BoldIcon /></ToggleButton>
 *
 *   variant: 'primary' | 'secondary' | 'tertiary' | 'ghost' | 'outline'
 *   size:    'sm' | 'md' | 'lg'
 *
 *   isSelected?  — controlled selected state
 *   onChange?    — callback(isSelected: boolean)
 *
 *
 * [2] toggle button group (mutually exclusive or multi-select)
 *
 *   import { ToggleButton, ToggleButtonGroup } from '@hui-component/toggle-button'
 *
 *   <ToggleButtonGroup selectionMode="single">
 *     <ToggleButton id="left">Left</ToggleButton>
 *     <ToggleButton id="center">Center</ToggleButton>
 *     <ToggleButton id="right">Right</ToggleButton>
 *   </ToggleButtonGroup>
 *
 *   selectionMode: 'single' | 'multiple'
 *   orientation:   'horizontal' | 'vertical'
 *   isDetached?  — gaps between buttons instead of attached
 */

// !!! RE-EXPORTS !!! \\

export { ToggleButton }                   from '@heroui/react'
export { ToggleButtonGroup }              from '@heroui/react'
export { toggleButtonVariants }           from '@heroui/react'
export { toggleButtonGroupVariants }      from '@heroui/react'
export type { ToggleButtonVariants }      from '@heroui/react'
export type { ToggleButtonGroupVariants } from '@heroui/react'

export type {
  ToggleButtonProps,
  ToggleButtonRootProps,
  ToggleButtonGroupProps,
  ToggleButtonGroupRootProps,
} from '@heroui/react'
