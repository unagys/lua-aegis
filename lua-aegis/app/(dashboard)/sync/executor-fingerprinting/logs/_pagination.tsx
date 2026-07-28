'use client'

import { useState, useCallback } from 'react'
import { Pagination }       from '@hui-component/pagination'
import { Table }            from '@hui-component/table'
import { Select, ListBox }  from '@hui-component/select'

// - small reusable client-side pagination for the operator log tables. the footer carries a            - \\
// - rows-per-page selector (15/25/50/100) + page nav, and hides entirely for lists that fit in the     - \\
// - smallest page size. mirrors the established Select pattern in app/(dashboard)/users/page.tsx.       - \\

// - rows-per-page options for the footer selector. the first entry is the default page size. - \\
const __PAGE_SIZE_OPTIONS = [15, 25, 50, 100]
const __DEFAULT_PAGE_SIZE = __PAGE_SIZE_OPTIONS[0]

export interface paged<T> {
  page_rows    : T[]
  page         : number
  set_page     : (n: number) => void
  total_pages  : number
  from         : number
  to           : number
  total        : number
  page_size    : number
  set_page_size: (n: number) => void
}

/**
 * @description slice an array into a stable current page. page auto-clamps when rows shrink (no effect
 *   needed), so callers can feed a live-growing list safely.
 * @param {T[]} rows
 * @param {number} [initial_size] initial rows-per-page; the user can change it via the footer selector
 * @returns {paged<T>}
 */
// - camelCase on purpose: react only recognises a custom hook when it is named useXxx. a snake_case - \\
// - name hides it from rules-of-hooks, devtools and the compiler, so hooks are the one exception to - \\
// - the repo naming convention.                                                                      - \\
export function usePagination<T>(rows: T[], initial_size: number = __DEFAULT_PAGE_SIZE): paged<T> {

  const [page_size, __set_page_size] = useState(initial_size)
  const [raw_page,  set_page]        = useState(1)

  // - changing rows-per-page snaps back to page 1 (standard table behavior) - \\
  const set_page_size = useCallback((n: number) => { __set_page_size(n); set_page(1) }, [])

  const total       = rows.length
  const total_pages = Math.max(1, Math.ceil(total / page_size))
  const page        = Math.min(Math.max(1, raw_page), total_pages)
  const start       = (page - 1) * page_size
  const page_rows   = rows.slice(start, start + page_size)
  const from        = total === 0 ? 0 : start + 1
  const to          = Math.min(start + page_size, total)

  return { page_rows, page, set_page, total_pages, from, to, total, page_size, set_page_size }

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
 * @description the `Table.Footer` strip: a rows-per-page selector + page nav. hides entirely for lists
 *   that fit in the smallest page size, so callers can always mount it. the page nav only renders once
 *   the chosen page size yields more than one page.
 * @param {LogPaginationProps} props
 * @returns {JSX.Element | null}
 */
export function LogPagination({ state }: LogPaginationProps) {

  const { page, set_page, total_pages, from, to, total, page_size, set_page_size } = state

  // - hide the whole strip for lists short enough to fit in the smallest page size - \\
  if (total <= __PAGE_SIZE_OPTIONS[0]) return null

  return (
    <Table.Footer>
      <div className="flex w-full flex-wrap items-center justify-between gap-3">

        {/* - rows-per-page selector - */}
        <Select
          aria-label       ="Rows per page"
          selectedKey      ={String(page_size)}
          onSelectionChange={key => { if (key) set_page_size(Number(key)) }}
          className="w-32 min-w-0"
        >
          <Select.Trigger className="bg-foreground/[0.06] hover:bg-foreground/[0.09] whitespace-nowrap">
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              {__PAGE_SIZE_OPTIONS.map(n => (
                <ListBox.Item key={n} id={String(n)} textValue={`${n} / page`}>
                  {n} / page <ListBox.ItemIndicator />
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>

        <Pagination size="sm">
          <Pagination.Summary>{from} to {to} of {total} results</Pagination.Summary>
          {total_pages > 1 && (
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
          )}
        </Pagination>

      </div>
    </Table.Footer>
  )

}
