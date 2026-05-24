'use client'

// - parameter / field reference table — uses HeroUI Table so theming, hover, focus, and a11y are - \\
// - handled by the design system. Chip for the required badge.                                    - \\
import { cn }    from '@/lib/utils'
import { Table } from '@hui-component/table'
import { Chip }  from '@hui-component/chip'

export interface docs_table_row {
  name       : string
  type      ?: string
  required  ?: boolean
  description: React.ReactNode
}

export function DocsTable({
  caption,
  rows,
}: {
  caption?: string
  rows    : docs_table_row[]
}) {
  return (
    <div className="my-4">
      {caption && (
        <p className="mb-2 text-[12.5px] font-medium text-foreground/70">
          {caption}
        </p>
      )}
      <Table variant="secondary">
        <Table.ScrollContainer>
          <Table.Content aria-label={caption ?? 'Field reference'}>
            <Table.Header>
              <Table.Column id="field" isRowHeader>Field</Table.Column>
              <Table.Column id="type">Type</Table.Column>
              <Table.Column id="description">Description</Table.Column>
            </Table.Header>
            <Table.Body items={rows.map((r, i) => ({ ...r, id: r.name + '-' + i }))}>
              {(r) => (
                <Table.Row id={r.id} textValue={r.name}>
                  <Table.Cell>
                    <span className="font-mono text-[12.5px] text-foreground break-all">{r.name}</span>
                    {r.required && (
                      <Chip color="danger" variant="soft" size="sm" className="ml-1.5 align-middle text-[10px]">
                        required
                      </Chip>
                    )}
                  </Table.Cell>
                  <Table.Cell>
                    <span className="font-mono text-[12px] text-muted">{r.type ?? '—'}</span>
                  </Table.Cell>
                  <Table.Cell>
                    <div className={cn(
                      'text-[13px] leading-relaxed text-foreground/80',
                      '[&_code]:rounded [&_code]:bg-default [&_code]:px-[5px] [&_code]:py-[2px] [&_code]:text-[12px] [&_code]:font-mono [&_code]:text-foreground',
                    )}>
                      {r.description}
                    </div>
                  </Table.Cell>
                </Table.Row>
              )}
            </Table.Body>
          </Table.Content>
        </Table.ScrollContainer>
      </Table>
    </div>
  )
}
