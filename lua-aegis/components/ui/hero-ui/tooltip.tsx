'use client'

// - heroui v3 tooltip - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/tooltip
 *
 *   import { Tooltip } from '@hui-component/tooltip'
 *
 *   <Tooltip>
 *     <Tooltip.Trigger>
 *       <button>Hover me</button>
 *     </Tooltip.Trigger>
 *     <Tooltip.Content>
 *       Tooltip text here
 *     </Tooltip.Content>
 *   </Tooltip>
 *
 *   with arrow:
 *   <Tooltip>
 *     <Tooltip.Trigger><button>Hover</button></Tooltip.Trigger>
 *     <Tooltip.Content showArrow>
 *       With arrow
 *       <Tooltip.Arrow />
 *     </Tooltip.Content>
 *   </Tooltip>
 *
 *   Tooltip.Content props:
 *     placement? — 'top' | 'bottom' | 'left' | 'right' (and cross-axis variants)
 *     offset?    — distance from trigger (px)
 *     showArrow? — show arrow pointing to trigger
 */

// !!! RE-EXPORTS !!! \\

export { Tooltip }           from '@heroui/react'
export { tooltipVariants }   from '@heroui/react'
export type { TooltipVariants } from '@heroui/react'

export type {
  TooltipProps,
  TooltipRootProps,
  TooltipTriggerProps,
  TooltipContentProps,
  TooltipArrowProps,
} from '@heroui/react'
