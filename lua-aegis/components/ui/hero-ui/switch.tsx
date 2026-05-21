'use client'

// - heroui v3 switch + switch-group - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/switch
 *
 * [1] single switch
 *
 *   import { Switch } from '@hui-component/switch'
 *
 *   <Switch>
 *     <Switch.Control>
 *       <Switch.Thumb />
 *     </Switch.Control>
 *     <Switch.Content>Enable notifications</Switch.Content>
 *   </Switch>
 *
 *   with icon:
 *   <Switch>
 *     <Switch.Control>
 *       <Switch.Thumb>
 *         <Switch.Icon><MyIcon /></Switch.Icon>
 *       </Switch.Thumb>
 *     </Switch.Control>
 *   </Switch>
 *
 *   size:       'sm' | 'md' | 'lg'
 *   isSelected? — controlled
 *   isDisabled? — disabled state
 *   onChange?   — callback
 *
 *
 * [2] switch group
 *
 *   import { Switch, SwitchGroup } from '@hui-component/switch'
 *
 *   <SwitchGroup label="Preferences" orientation="vertical">
 *     <Switch value="emails">
 *       <Switch.Control><Switch.Thumb /></Switch.Control>
 *       <Switch.Content>Email updates</Switch.Content>
 *     </Switch>
 *     <Switch value="sms">
 *       <Switch.Control><Switch.Thumb /></Switch.Control>
 *       <Switch.Content>SMS alerts</Switch.Content>
 *     </Switch>
 *   </SwitchGroup>
 */

// !!! RE-EXPORTS !!! \\

export { Switch }              from '@heroui/react'
export { SwitchGroup }         from '@heroui/react'
export { switchVariants }      from '@heroui/react'
export type { SwitchVariants } from '@heroui/react'

export type {
  SwitchProps,
  SwitchRootProps,
  SwitchContentProps,
  SwitchControlProps,
  SwitchThumbProps,
  SwitchIconProps,
} from '@heroui/react'
