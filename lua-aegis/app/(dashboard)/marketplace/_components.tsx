'use client'

// - shared bits for the Marketplace tabs. - \\

import { Copy }     from '@solar-icons/react'
import { Switch }   from '@hui-component/switch'
import { Button }   from '@hui-component/button'
import { Input }    from '@hui-component/input'
import { Card }     from '@hui-component/card'
import { Table }    from '@hui-component/table'
import { Skeleton } from '@hui-component/skeleton'
import { toast }    from '@hui-component/toast'

interface ToggleRowProps {
  label    : string
  desc     : string
  value    : boolean
  onChange : (v: boolean) => void
  disabled?: boolean
}

export function ToggleRow({ label, desc, value, onChange, disabled }: ToggleRowProps) {
  return (
    <div className="flex items-center justify-between gap-4 py-3.5 border-b border-foreground/[0.05] last:border-0">
      <div className="min-w-0">
        <span className="text-sm text-foreground/80 font-medium">{label}</span>
        <p className="text-xs text-foreground/35 mt-0.5 leading-relaxed">{desc}</p>
      </div>
      <Switch isSelected={value} onChange={onChange} isDisabled={disabled} className="shrink-0">
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch>
    </div>
  )
}

interface CopyFieldProps {
  label: string
  value: string
  hint ?: string
}

export function CopyField({ label, value, hint }: CopyFieldProps) {

  const copy = () => {
    navigator.clipboard?.writeText(value).then(() => toast.success(`${label} copied`)).catch(() => {})
  }

  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-foreground/50">
        {label}{hint && <span className="font-normal text-foreground/30 ml-1.5">{hint}</span>}
      </p>
      <div className="flex gap-2">
        <Input value={value} readOnly className="bg-foreground/[0.04] w-full font-mono text-xs" />
        <Button variant="secondary" size="sm" onPress={copy}><Copy size={14} color="currentColor" /></Button>
      </div>
    </div>
  )
}

// - the icon is the same glyph the sidebar uses for that tab, laid out like every other page header - \\
// - in the dashboard (settings/theme, settings/billing): bare 16px glyph, subtitle indented past it. - \\
export function SectionHeader({ icon, title, subtitle }: { icon?: React.ReactNode; title: string; subtitle: string }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2.5">
        {icon && <span className="shrink-0 text-foreground/45">{icon}</span>}
        <h2 className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>{title}</h2>
      </div>
      <p className={`text-[13px] text-foreground/40 leading-relaxed mt-1 ${icon ? 'pl-6.5' : ''}`}>{subtitle}</p>
    </div>
  )
}

// !!! LOADING SKELETONS !!! \\

// - the tab chrome (title, column headers) is static, so it renders for real while loading and only  - \\
// - the data gets a placeholder. that is what keeps the skeleton from shifting once the fetch lands. - \\

export interface skeleton_column {
  id        : string
  label     : React.ReactNode
  cell      : string
  className?: string
}

/**
 * @description tab header shown while a Marketplace tab loads — real copy plus a placeholder sized
 *   like the tab's action button.
 * @param {{ icon?: React.ReactNode, title: string, subtitle: string, action?: boolean }} props tab icon, copy and whether the tab has an action button.
 * @returns {JSX.Element}
 */
export function TabHeaderSkeleton({ icon, title, subtitle, action = false }: {
  icon?: React.ReactNode; title: string; subtitle: string; action?: boolean
}) {

  return (
    <div className="flex items-start justify-between gap-3">
      <SectionHeader icon={icon} title={title} subtitle={subtitle} />
      {action && <Skeleton className="h-8 w-28 rounded-lg shrink-0" />}
    </div>
  )

}

/**
 * @description table placeholder built from the tab's real columns — the first column is the row
 *   header, matching every Marketplace table.
 * @param {{ label: string, columns: skeleton_column[], rows?: number }} props aria label, column spec, and row count.
 * @returns {JSX.Element}
 */
export function TableSkeleton({ label, columns, rows = 5 }: {
  label: string; columns: skeleton_column[]; rows?: number
}) {

  return (
    <Card>
      <Card.Content className="p-0">
        <Table>
          <Table.ScrollContainer>
            <Table.Content aria-label={label}>
              <Table.Header>
                {columns.map((c, i) => (
                  <Table.Column key={c.id} id={c.id} isRowHeader={i === 0} className={c.className ?? 'whitespace-nowrap'}>
                    {c.label}
                  </Table.Column>
                ))}
              </Table.Header>
              <Table.Body>
                {Array.from({ length: rows }).map((_, r) => (
                  <Table.Row key={r} id={`skeleton_row_${r}`}>
                    {columns.map(c => (
                      <Table.Cell key={c.id}><Skeleton className={c.cell} /></Table.Cell>
                    ))}
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Content>
          </Table.ScrollContainer>
        </Table>
      </Card.Content>
    </Card>
  )

}

/**
 * @description placeholder for one label/description row that carries a switch, mirroring ToggleRow.
 * @returns {JSX.Element}
 */
export function ToggleRowSkeleton() {

  return (
    <div className="flex items-center justify-between gap-4 py-3.5 border-b border-foreground/[0.05] last:border-0">
      <div className="min-w-0 space-y-2">
        <Skeleton className="h-3.5 w-32 rounded" />
        <Skeleton className="h-3 w-64 max-w-full rounded" />
      </div>
      <Skeleton className="h-5 w-9 rounded-full shrink-0" />
    </div>
  )

}

/**
 * @description placeholder for a CopyField — label, read-only input and the copy button.
 * @returns {JSX.Element}
 */
export function CopyFieldSkeleton() {

  return (
    <div className="space-y-1.5">
      <Skeleton className="h-3 w-24 rounded" />
      <div className="flex gap-2">
        <Skeleton className="h-9 flex-1 rounded-lg" />
        <Skeleton className="h-9 w-10 rounded-lg shrink-0" />
      </div>
    </div>
  )

}
