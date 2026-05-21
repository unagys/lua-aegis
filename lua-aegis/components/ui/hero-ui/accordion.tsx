'use client'

// - heroui v3 accordion - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/accordion
 *
 *   import { Accordion } from '@hui-component/accordion'
 *
 *   <Accordion>
 *     <Accordion.Item id="faq-1">
 *       <Accordion.Heading>
 *         <Accordion.Trigger>
 *           What is this?
 *           <Accordion.Indicator />
 *         </Accordion.Trigger>
 *       </Accordion.Heading>
 *       <Accordion.Panel>
 *         <Accordion.Body>
 *           Content of the accordion panel.
 *         </Accordion.Body>
 *       </Accordion.Panel>
 *     </Accordion.Item>
 *
 *     <Accordion.Item id="faq-2">
 *       <Accordion.Heading>
 *         <Accordion.Trigger>
 *           Another question
 *           <Accordion.Indicator />
 *         </Accordion.Trigger>
 *       </Accordion.Heading>
 *       <Accordion.Panel>
 *         <Accordion.Body>
 *           Another answer.
 *         </Accordion.Body>
 *       </Accordion.Panel>
 *     </Accordion.Item>
 *   </Accordion>
 *
 *   variant:       'plain' | 'bordered' | 'elevated'
 *   hideSeparator? — hide divider between items
 */

// !!! RE-EXPORTS !!! \\

export { Accordion }           from '@heroui/react'
export { accordionVariants }   from '@heroui/react'
export type { AccordionVariants } from '@heroui/react'

export type {
  AccordionProps,
  AccordionRootProps,
  AccordionItemProps,
  AccordionHeadingProps,
  AccordionTriggerProps,
  AccordionPanelProps,
  AccordionIndicatorProps,
  AccordionBodyProps,
} from '@heroui/react'
