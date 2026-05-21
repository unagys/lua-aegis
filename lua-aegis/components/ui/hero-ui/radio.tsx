'use client'

// - heroui v3 radio + radio-group - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/radio
 *
 *   import { Radio, RadioGroup } from '@hui-component/radio'
 *
 *   <RadioGroup
 *     label="Plan"
 *     value={plan}
 *     onChange={set_plan}
 *   >
 *     <Radio value="free">
 *       <Radio.Control><Radio.Indicator /></Radio.Control>
 *       <Radio.Content>Free</Radio.Content>
 *     </Radio>
 *     <Radio value="pro">
 *       <Radio.Control><Radio.Indicator /></Radio.Control>
 *       <Radio.Content>Pro</Radio.Content>
 *     </Radio>
 *   </RadioGroup>
 *
 *   RadioGroup props:
 *     value?        — controlled selected value
 *     defaultValue? — uncontrolled default
 *     onChange?     — callback(value: string)
 *     orientation?  — 'horizontal' | 'vertical'
 *     isDisabled?   — disables all radios
 */

// !!! RE-EXPORTS !!! \\

export { Radio }             from '@heroui/react'
export { RadioGroup }        from '@heroui/react'
export { radioVariants }     from '@heroui/react'
export type { RadioVariants } from '@heroui/react'

export type {
  RadioProps,
  RadioRootProps,
  RadioControlProps,
  RadioIndicatorProps,
  RadioContentProps,
} from '@heroui/react'
