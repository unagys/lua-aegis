'use client'

import { useState }    from 'react'
import { Pagination }  from '@hui-component/pagination'
import { Table }       from '@hui-component/table'

// - small reusable client-side pagination for the operator log tables. footer only renders when the   - \\
// - row count exceeds the page size (default 100), so short lists stay clean. mirrors the established  - \\
// - pattern in app/(dashboard)/users/page.tsx (get_page_list + Pagination.Summary/Content/Prev/Next).   - \\

const __PAGE_SIZE = 100

export interface paged<T> {
  page_rows  : T[]
  page       : number
  set_page   : (n: number) => void
  total_pages: number
  from       : number
  to         : number
  total      : number
}

/**
 * @description slice an array into a stable current page. page auto-clamps when rows shrink (no effect
 *   needed), so callers can feed a live-growing list safely.
 * @param {T[]} rows
 * @param {number} [page_size]
 * @returns {paged<T>}
 */
export function use_pagination<T>(rows: T[], page_size: number = __PAGE_SIZE): paged<T> {

  const [raw_page, set_page] = useState(1)

  const total       = rows.length
  const total_pages = Math.max(1, Math.ceil(total / page_size))
  const page        = Math.min(Math.max(1, raw_page), total_pages)
  const start       = (page - 1) * page_size
  const page_rows   = rows.slice(start, start + page_size)
  const from        = total === 0 ? 0 : start + 1
  const to          = Math.min(start + page_size, total)

  return { page_rows, page, set_page, total_pages, from, to, total }

}

// - page-number list with ellipsis for long ranges (same heuristic as the users table). - \\
function __page_list(current: number, total: number): (number | 'ellipsis')[] {

  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)

  const __out: (number | 'ellipsis')[] = [1]
  if (current > 3) __out.push('ellipsis')
  for (let __p = Math.max(2, current - 1); __p <= Math.min(total - 1, current + 1); __p++) __out.push(__p)
  if (current < total - 2) __out.push('ellipsis')
  __out.push(total)
  return __out

}

interface LogPaginationProps {
  state: paged<unknown>
}

/**
 * @description the `Table.Footer` pagination strip. renders nothing for single-page lists, so callers
 *   can always mount it and it self-hides under the >100-row threshold.
 * @param {LogPaginationProps} props
 * @returns {JSX.Element | null}
 */
export function LogPagination({ state }: LogPaginationProps) {

  const { page, set_page, total_pages, from, to, total } = state
  if (total_pages <= 1) return null

  return (
    <Table.Footer>
      <Pagination size="sm">
        <Pagination.Summary>{from} to {to} of {total} results</Pagination.Summary>
        <Pagination.Content>
          <Pagination.Item>
            <Pagination.Previous isDisabled={page === 1} onPress={() => set_page(page - 1)}>
              <Pagination.PreviousIcon />
              Prev
            </Pagination.Previous>
          </Pagination.Item>

          {__page_list(page, total_pages).map((__p, __i) =>
            __p === 'ellipsis' ? (
              <Pagination.Item key={`ellipsis-${__i}`}>
                <Pagination.Ellipsis />
              </Pagination.Item>
            ) : (
              <Pagination.Item key={__p}>
                <Pagination.Link isActive={__p === page} onPress={() => set_page(__p)}>{__p}</Pagination.Link>
              </Pagination.Item>
            ),
          )}

          <Pagination.Item>
            <Pagination.Next isDisabled={page === total_pages} onPress={() => set_page(page + 1)}>
              Next
              <Pagination.NextIcon />
            </Pagination.Next>
          </Pagination.Item>
        </Pagination.Content>
      </Pagination>
    </Table.Footer>
  )

}
