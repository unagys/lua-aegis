'use client'

// - heroui v3 slider - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/slider
 *
 *   import { Slider } from '@hui-component/slider'
 *
 *   <Slider defaultValue={[50]} minValue={0} maxValue={100}>
 *     <Slider.Output />
 *     <Slider.Track>
 *       <Slider.Fill />
 *       <Slider.Thumb />
 *     </Slider.Track>
 *   </Slider>
 *
 *   range slider (two thumbs):
 *   <Slider defaultValue={[20, 80]} minValue={0} maxValue={100}>
 *     <Slider.Output />
 *     <Slider.Track>
 *       <Slider.Fill />
 *       <Slider.Thumb index={0} />
 *       <Slider.Thumb index={1} />
 *     </Slider.Track>
 *   </Slider>
 *
 *   orientation: 'horizontal' | 'vertical'
 *   step?        — step size (default 1)
 *   onChange?    — callback(value: number[])
 *
 *   Slider.Marks — tick marks along the track
 */

// !!! RE-EXPORTS !!! \\

export { Slider }           from '@heroui/react'
export { sliderVariants }   from '@heroui/react'
export type { SliderVariants } from '@heroui/react'

export type {
  SliderProps,
  SliderRootProps,
} from '@heroui/react'
