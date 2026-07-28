'use client'

// - Storefront layout — owns the store config fetch + the chrome every section shares: the header, the - \\
// - setup checklist while the store isn't live, the live toggles and the public store link. the        - \\
// - Branding / Payment methods / Legal sub-pages render inside it and read state from StorefrontContext. - \\

import { useCallback, useEffect, useState } from 'react'
import { csrf_fetch }                       from '@/lib/utils'
import { Card }                             from '@hui-component/card'
import { Skeleton }                         from '@hui-component/skeleton'
import { toast }                            from '@hui-component/toast'
import { ToggleRow, CopyField, SectionHeader,
         TabHeaderSkeleton,
         ToggleRowSkeleton,
         CopyFieldSkeleton }                from '../_components'
import { StorefrontContext }                from './_context'
import type { manage_data }                 from './_context'

const __title    = 'Storefront'
const __subtitle = 'Connect your own payment gateway — money goes straight to you. A verified webhook mints the key automatically.'

/**
 * @description loading view for the storefront shell — the header, the store-wide switches, a stand-in
 *   for whichever section is mounted, and the public store link.
 * @returns {JSX.Element}
 */
function StorefrontSkeleton() {

  return (
    <div className="space-y-5">

      <TabHeaderSkeleton title={__title} subtitle={__subtitle} />

      <Card>
        <div className="px-4">
          <ToggleRowSkeleton />
          <ToggleRowSkeleton />
        </div>
      </Card>

      {/* - the mounted section is unknown while the config is in flight, so this stands in for it. - */}
      <Card>
        <div className="px-4 py-4 space-y-4">
          <div className="space-y-2">
            <Skeleton className="h-4 w-28 rounded" />
            <Skeleton className="h-3 w-72 max-w-full rounded" />
          </div>
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3">
                <Skeleton className="size-9 rounded-lg shrink-0" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3.5 w-32 rounded" />
                  <Skeleton className="h-3 w-48 max-w-full rounded" />
                </div>
                <Skeleton className="h-8 w-20 rounded-lg shrink-0" />
              </div>
            ))}
          </div>
        </div>
      </Card>

      <Card>
        <div className="px-4 py-4">
          <CopyFieldSkeleton />
        </div>
      </Card>

    </div>
  )

}

// !!! LAYOUT !!! \\

/**
 * @description storefront shell — fetches the store config once and shares it with every section.
 * @param {{ children: React.ReactNode }} props
 * @returns {JSX.Element}
 */
export default function StorefrontLayout({ children }: { children: React.ReactNode }) {

  const [loading,  set_loading]  = useState(true)
  const [data,     set_data]     = useState<manage_data | null>(null)
  const [busy,     set_busy]     = useState(false)

  const reload = useCallback(async () => {
    try {
      const m = await fetch('/api/v3/store/manage').then(r => r.json())
      if (m.success) set_data(m.data as manage_data)
    } catch { /* - non-fatal - */ }
    finally { set_loading(false) }
  }, [])

  useEffect(() => { reload() }, [reload])

  const patch = useCallback(async (body: Partial<manage_data>): Promise<boolean> => {
    if (!data) return false
    set_data({ ...data, ...body })
    try {
      const res  = await csrf_fetch('/api/v3/store/manage', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const json = await res.json()
      if (!res.ok || !json.success) { toast.danger(json.error ?? 'Failed to save'); reload(); return false }
      return true
    } catch { toast.danger('Something went wrong'); reload(); return false }
  }, [data, reload])

  if (loading || !data) return <StorefrontSkeleton />

  return (
    <StorefrontContext.Provider value={{ data, busy, set_busy, reload, patch }}>
      <div className="space-y-5">

        <SectionHeader title={__title} subtitle={__subtitle} />

        {/* - store-wide switches — relevant on every section, so they live in the shell. - */}
        <Card>
          <div className="px-4">
            <ToggleRow label="Store live" desc="Open your public store page so buyers can purchase." value={data.enabled} onChange={v => patch({ enabled: v })} />
            <ToggleRow label="Require Discord" desc="Buyers connect Discord before paying. The key is whitelisted to their Discord account." value={data.require_discord} onChange={v => patch({ require_discord: v })} />
          </div>
        </Card>

        {children}

        <Card>
          <div className="px-4 py-4">
            <CopyField label="Store page" value={data.store_url} hint="share this with buyers" />
          </div>
        </Card>

      </div>
    </StorefrontContext.Provider>
  )

}
