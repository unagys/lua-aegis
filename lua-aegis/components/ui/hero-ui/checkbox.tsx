'use client'

// - heroui v3 checkbox + checkbox-group - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/checkbox
 *
 * [1] single checkbox
 *
 *   import { Checkbox } from '@hui-component/checkbox'
 *
 *   <Checkbox>
 *     <Checkbox.Control>
 *       <Checkbox.Indicator />
 *     </Checkbox.Control>
 *     <Checkbox.Content>Accept terms</Checkbox.Content>
 *   </Checkbox>
 *
 *   variant: 'solid' | 'outline'
 *
 *
 * [2] checkbox group
 *
 *   import { CheckboxGroup, Checkbox } from '@hui-component/checkbox'
 *
 *   <CheckboxGroup
 *     label="Options"
 *     value={selected}
 *     onChange={set_selected}
 *   >
 *     <Checkbox value="a">
 *       <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
 *       <Checkbox.Content>Option A</Checkbox.Content>
 *     </Checkbox>
 *     <Checkbox value="b">
 *       <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
 *       <Checkbox.Content>Option B</Checkbox.Content>
 *     </Checkbox>
 *   </CheckboxGroup>
 *
 *   orientation: 'horizontal' | 'vertical'
 */

// !!! RE-EXPORTS !!! \\

export { Checkbox }             from '@heroui/react'
export { CheckboxGroup }        from '@heroui/react'
export { checkboxVariants }     from '@heroui/react'
export type { CheckboxVariants } from '@heroui/react'

export type {
  CheckboxProps,
  CheckboxRootProps,
  CheckboxControlProps,
  CheckboxIndicatorProps,
  CheckboxContentProps,
} from '@heroui/react'
