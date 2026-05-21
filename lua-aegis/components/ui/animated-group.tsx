'use client'

import * as React            from 'react'
import { motion,
         type Variants }     from 'motion/react'
import { cn }                from '@/lib/utils'

// - thin wrapper around motion's stagger primitive. accepts a `variants` prop with two members:    - \\
// -   container.visible.transition.staggerChildren  → delay between child reveals                   - \\
// -   item    (hidden / visible)                    → per-child enter animation                      - \\
// - children are wrapped in motion.div automatically and inherit the `item` variants. typed loosely - \\
// - on the variants side because motion's Variant typedef rejects plain literal strings (e.g.        - \\
// - `type: 'spring'` is inferred as `string` not `AnimationGeneratorType`); accepting Variants \| any  - \\
// - keeps callsite syntax ergonomic without `as const` boilerplate.                                    - \\

interface AnimatedGroupProps {
  variants  : { container?: Variants; item?: Variants } | Record<string, unknown>
  className ?: string
  children   : React.ReactNode
}

/**
 * @description stagger-animate a group of children using motion/react. usage:
 *   <AnimatedGroup variants={{ container: {...}, item: {...} }}>
 *     <h1>line one</h1>
 *     <p>line two</p>
 *   </AnimatedGroup>
 *   each direct child receives the `item` variants via a wrapping motion.div.
 * @param {AnimatedGroupProps} props
 * @returns {JSX.Element}
 */
export function AnimatedGroup({
  variants,
  className,
  children,
}: AnimatedGroupProps) {

  const __v = variants as { container?: Variants; item?: Variants }

  return (
    <motion.div
      initial   ="hidden"
      animate   ="visible"
      variants  ={__v.container}
      className ={cn(className)}
    >
      {React.Children.map(children, (child, idx) => (
        <motion.div key={idx} variants={__v.item}>
          {child}
        </motion.div>
      ))}
    </motion.div>
  )

}
