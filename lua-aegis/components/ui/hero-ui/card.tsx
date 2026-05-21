'use client'

// - heroui v3 card - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/card
 *
 * [1] basic card
 *
 *   import { Card } from '@hui-component/card'
 *
 *   <Card>
 *     <Card.Header>
 *       <Card.Title>Title</Card.Title>
 *       <Card.Description>Description text here</Card.Description>
 *     </Card.Header>
 *     <Card.Content>
 *       main content here
 *     </Card.Content>
 *     <Card.Footer>
 *       footer content
 *     </Card.Footer>
 *   </Card>
 *
 *   variant: 'outlined' | 'elevated' | 'filled'
 *
 *
 * [2] minimal usage
 *
 *   <Card variant="outlined">
 *     <Card.Content>content</Card.Content>
 *   </Card>
 */

// !!! RE-EXPORTS !!! \\

export { Card }           from '@heroui/react'
export { cardVariants }   from '@heroui/react'

export type {
  CardProps,
  CardRootProps,
  CardHeaderProps,
  CardTitleProps,
  CardDescriptionProps,
  CardContentProps,
  CardFooterProps,
} from '@heroui/react'
