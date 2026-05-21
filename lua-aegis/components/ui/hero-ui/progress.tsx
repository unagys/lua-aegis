'use client'

// - heroui v3 progress-bar + progress-circle - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/progress
 *
 * [1] progress bar
 *
 *   import { ProgressBar } from '@hui-component/progress'
 *
 *   <ProgressBar value={60} minValue={0} maxValue={100}>
 *     <ProgressBar.Output />
 *     <ProgressBar.Track>
 *       <ProgressBar.Fill />
 *     </ProgressBar.Track>
 *   </ProgressBar>
 *
 *   value?    — current value (0–100 by default)
 *   minValue? — minimum (default 0)
 *   maxValue? — maximum (default 100)
 *   isIndeterminate? — animated indeterminate state
 *
 *
 * [2] progress circle
 *
 *   import { ProgressCircle } from '@hui-component/progress'
 *
 *   <ProgressCircle value={75}>
 *     <ProgressCircle.Track>
 *       <ProgressCircle.TrackCircle />
 *       <ProgressCircle.FillCircle />
 *     </ProgressCircle.Track>
 *   </ProgressCircle>
 *
 *   isIndeterminate? — spinning indeterminate state
 */

// !!! RE-EXPORTS !!! \\

export { ProgressBar }             from '@heroui/react'
export { ProgressCircle }          from '@heroui/react'
export { progressBarVariants }     from '@heroui/react'
export { progressCircleVariants }  from '@heroui/react'
export type { ProgressBarVariants }    from '@heroui/react'
export type { ProgressCircleVariants } from '@heroui/react'
