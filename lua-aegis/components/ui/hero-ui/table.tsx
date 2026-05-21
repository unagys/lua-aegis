'use client'

// - heroui v3 table - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/table
 *
 *   import { Table } from '@hui-component/table'
 *
 *   <Table>
 *     <Table.Content>
 *       <Table.Header>
 *         <Table.Column id="name" isRowHeader>Name</Table.Column>
 *         <Table.Column id="role">Role</Table.Column>
 *         <Table.Column id="status">Status</Table.Column>
 *       </Table.Header>
 *       <Table.Body>
 *         <Table.Row id="u1">
 *           <Table.Cell>Kiara</Table.Cell>
 *           <Table.Cell>Admin</Table.Cell>
 *           <Table.Cell>Active</Table.Cell>
 *         </Table.Row>
 *         <Table.Row id="u2">
 *           <Table.Cell>Becca</Table.Cell>
 *           <Table.Cell>Member</Table.Cell>
 *           <Table.Cell>Banned</Table.Cell>
 *         </Table.Row>
 *       </Table.Body>
 *     </Table.Content>
 *   </Table>
 *
 *   variant:      'plain' | 'outlined' | 'elevated'
 *   selectionMode: 'single' | 'multiple' | 'none'
 *
 *   Table.ScrollContainer — horizontal scroll wrapper
 *   Table.LoadMore        — virtual scroll load-more row
 *   Table.Footer          — table footer section
 */

// !!! RE-EXPORTS !!! \\

export { Table }           from '@heroui/react'
export { tableVariants }   from '@heroui/react'
export type { TableVariants } from '@heroui/react'

export type {
  TableProps,
  TableRootProps,
  TableBodyProps,
  TableCellProps,
  TableColumnProps,
  TableHeaderProps,
  TableRowProps,
  TableFooterProps,
} from '@heroui/react'
