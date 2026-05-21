'use client'

// - heroui v3 pagination - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/pagination
 *
 *   import { Pagination } from '@hui-component/pagination'
 *
 *   <Pagination>
 *     <Pagination.Content>
 *       <Pagination.Previous />
 *       <Pagination.Item><Pagination.Link href="?p=1" isActive>1</Pagination.Link></Pagination.Item>
 *       <Pagination.Item><Pagination.Link href="?p=2">2</Pagination.Link></Pagination.Item>
 *       <Pagination.Ellipsis />
 *       <Pagination.Item><Pagination.Link href="?p=10">10</Pagination.Link></Pagination.Item>
 *       <Pagination.Next />
 *     </Pagination.Content>
 *   </Pagination>
 *
 *   Pagination.Summary — page summary text (e.g. "1–10 of 100")
 *   Pagination.PreviousIcon / Pagination.NextIcon — custom icons
 */

// !!! RE-EXPORTS !!! \\

export { Pagination }           from '@heroui/react'
export { paginationVariants }   from '@heroui/react'
export type { PaginationVariants } from '@heroui/react'
