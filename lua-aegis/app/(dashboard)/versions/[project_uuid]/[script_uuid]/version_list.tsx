'use client'

// - per-script version list table for the Version History page. renders one row per saved snapshot - \\
// - (newest-first); the current build is chipped + its Restore is disabled.                         - \\
import { DocumentText, FolderOpen, Restart } from '@solar-icons/react'
import { Button }                from '@hui-component/button'
import { Chip }                  from '@hui-component/chip'
import { Skeleton }              from '@hui-component/skeleton'
import { Table }                 from '@hui-component/table'
import type { script_version_item } from '@/models'

// - bytes → compact size label - \\
function __fmt_size(n: number | null): string {

  if (n == null)        return '—'
  if (n < 1024)         return `${n} B`
  if (n < 1024 * 1024)  return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`

}

// - ISO timestamp → "5m ago" / "3h ago" / "2d ago", falling back to a short date past 30 days - \\
function __rel_time(iso: string): string {

  const t = new Date(iso).getTime()
  if (isNaN(t)) return '—'

  const mins = Math.floor((Date.now() - t) / 60_000)
  if (mins < 1)  return 'just now'
  if (mins < 60) return `${mins}m ago`

  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`

  const days = Math.floor(hrs / 24)
  if (days < 30) return `${days}d ago`

  return new Date(t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })

}

interface VersionListProps {
  versions  : script_version_item[] | undefined
  loading   : boolean
  on_restore: (version: script_version_item) => void
}

/**
 * @description versions table for a single script. shows a skeleton while first loading, an empty
 *   hint when there are no snapshots yet, otherwise the snapshot rows with a Restore action.
 * @param {VersionListProps} props
 * @returns {JSX.Element}
 */
export function VersionList({ versions, loading, on_restore }: VersionListProps) {

  if (loading && !versions) {
    return (
      <div className="space-y-2.5 px-1 py-2">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="flex items-center gap-4">
            <Skeleton className="h-4 w-24 rounded-md" />
            <Skeleton className="h-4 w-14 rounded-md ml-auto" />
            <Skeleton className="h-4 w-16 rounded-md" />
            <Skeleton className="h-7 w-20 rounded-lg" />
          </div>
        ))}
      </div>
    )
  }

  if (!versions || versions.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
        <div className="relative flex items-center justify-center w-12 h-12 rounded-2xl bg-foreground/[0.04] liquid-glass-border">
          <FolderOpen size={22} color="currentColor" className="text-foreground/20" />
        </div>
        <p className="text-sm text-foreground/35 max-w-sm">
          No version history yet. A snapshot is saved each time you upload a new script file.
        </p>
      </div>
    )
  }

  return (
    <Table className="[&_td]:py-2 [&_th]:py-2 [&_th]:font-normal">
      <Table.ScrollContainer>
        <Table.Content aria-label="Script versions">
          <Table.Header>
            <Table.Column id="version" isRowHeader>Version</Table.Column>
            <Table.Column id="size"               >Size</Table.Column>
            <Table.Column id="saved"              >Saved</Table.Column>
            <Table.Column id="actions"            >{''}</Table.Column>
          </Table.Header>
          <Table.Body>
            {versions.map(v => (
              <Table.Row key={v.id} id={v.id}>

                <Table.Cell>
                  <div className="flex items-center gap-2.5">
                    <DocumentText size={15} color="currentColor" className="shrink-0 text-foreground/25" />
                    <span className="text-sm text-foreground/80">Version {v.version_seq}</span>
                    {v.is_current && <Chip color="success" variant="soft" size="sm">Current</Chip>}
                  </div>
                </Table.Cell>

                <Table.Cell>
                  <span className="text-sm text-foreground/45">{__fmt_size(v.size_bytes)}</span>
                </Table.Cell>

                <Table.Cell>
                  <span
                    className="text-sm text-foreground/35 whitespace-nowrap"
                    title    ={new Date(v.created_at).toLocaleString('en-GB')}
                  >
                    {__rel_time(v.created_at)}
                  </span>
                </Table.Cell>

                <Table.Cell>
                  <div className="flex justify-end">
                    <Button
                      variant   ="secondary"
                      size      ="sm"
                      isDisabled={v.is_current}
                      onPress   ={() => on_restore(v)}
                    >
                      <Restart size={14} color="currentColor" />
                      Restore
                    </Button>
                  </div>
                </Table.Cell>

              </Table.Row>
            ))}
          </Table.Body>
        </Table.Content>
      </Table.ScrollContainer>
    </Table>
  )

}
