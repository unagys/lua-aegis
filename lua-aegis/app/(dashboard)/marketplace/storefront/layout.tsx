'use client'

// - Storefront layout — owns the store config fetch + the chrome every section shares: the header, the - \\
// - setup checklist while the store isn't live, the live toggles and the public store link. the        - \\
// - Branding / Payment methods / Legal sub-pages render inside it and read state from StorefrontContext. - \\

import { useCallback, useEffect, useState } from 'react'
import { csrf_fetch }                       from '@/lib/utils'
import { Shop }                             from '@solar-icons/react'
import { Card }                             from '@hui-component/card'
import { Alert }                            from '@hui-component/alert'
import { Button }                           from '@hui-component/button'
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

// - same glyph the sidebar uses for this tab. - \\
const __icon = <Shop size={18} color="currentColor" />

// !!! TEST MODE !!! \\

/**
 * @description test-mode card — mint / copy / revoke the private preview link that opens the storefront
 *   while "Store live" is still off, and warn when a published store can only take sandbox payments.
 * @param {{ preview_url: string | null; live_with_sandbox: boolean; reload: () => void }} props
 * @returns {JSX.Element}
 */
function TestModeCard({ preview_url, live_with_sandbox, reload }: { preview_url: string | null; live_with_sandbox: boolean; reload: () => void }) {

  const [working, set_working] = useState(false)

  const call = useCallback(async (method: 'POST' | 'DELETE', done: string) => {
    set_working(true)
    try {
      const res  = await csrf_fetch('/api/v3/store/manage/preview', { method })
      const json = await res.json()
      if (!res.ok || !json.success) { toast.danger(json.error ?? 'Failed'); return }
      toast.success(done)
      reload()
    } catch { toast.danger('Something went wrong') }
    finally { set_working(false) }
  }, [reload])

  return (
    <Card>
      <div className="px-4 py-4 space-y-3.5">

        <div>
          <p className="text-sm font-medium text-foreground/75">Test mode</p>
          <p className="text-[12.5px] text-foreground/40 leading-relaxed mt-0.5">
            Walk your own checkout before anyone else can. The preview link opens your store while it&apos;s still switched off,
            and any order placed through it — or through a sandbox payment method — is marked as a test and never counts as revenue.
          </p>
        </div>

        {/* - a published store with nothing but sandbox methods takes buyers to a checkout that moves no - */}
        {/* - real money. it stays a warning: a live store can legitimately have a sandbox gateway on the side. - */}
        {live_with_sandbox && (
          // - stock .alert is bg-surface + rounded-3xl, the exact tokens as .card--default, so nested in a - \\
          // - card it reads as an unbounded blob. a warning tint + tighter radius makes it an inset callout. - \\
          // - both mixes resolve against --surface because that is what .card--default paints behind this,  - \\
          // - and they are color-mixes rather than alpha fills, so the frame stays opaque at any stacking.   - \\
          <Alert
            status   ="warning"
            className="gap-3 rounded-2xl border px-3.5 py-3 shadow-none border-[color-mix(in_oklab,var(--warning)_42%,var(--surface))] bg-[color-mix(in_oklab,var(--warning)_14%,var(--surface))]"
          >
            <Alert.Indicator />
            <Alert.Content>
              {/* - HeroUI aligns the indicator against the TITLE line. a description-only alert leaves the - */}
              {/* - icon floating beside a wrapped paragraph, which is what read as untidy here.           - */}
              <Alert.Title>No money is reaching you</Alert.Title>
              <Alert.Description>
                Your store is live, but every enabled payment method is still in sandbox — buyers can complete a checkout that charges nothing.
              </Alert.Description>
            </Alert.Content>
          </Alert>
        )}

        {preview_url ? (
          <div className="space-y-2.5">
            <CopyField label="Preview link" value={preview_url} hint="works even while the store is off" />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm" onPress={() => window.open(preview_url, '_blank', 'noopener')}>Open preview</Button>
              <Button variant="secondary" size="sm" isDisabled={working} onPress={() => call('POST', 'New preview link created')}>Regenerate</Button>
              <Button variant="danger-soft" size="sm" isDisabled={working} onPress={() => call('DELETE', 'Preview link revoked')}>Revoke</Button>
            </div>
          </div>
        ) : (
          <div className="flex justify-end">
            <Button variant="secondary" size="sm" isDisabled={working} onPress={() => call('POST', 'Preview link created')}>
              {working ? 'Creating…' : 'Create preview link'}
            </Button>
          </div>
        )}

      </div>
    </Card>
  )

}

/**
 * @description loading view for the storefront shell — the header, the store-wide switches, a stand-in
 *   for whichever section is mounted, and the public store link.
 * @returns {JSX.Element}
 */
function StorefrontSkeleton() {

  return (
    <div className="space-y-5">

      <TabHeaderSkeleton icon={__icon} title={__title} subtitle={__subtitle} />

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

        <SectionHeader icon={__icon} title={__title} subtitle={__subtitle} />

        {/* - store-wide switches — relevant on every section, so they live in the shell. - */}
        <Card>
          <div className="px-4">
            <ToggleRow label="Store live" desc="Open your public store page so buyers can purchase." value={data.enabled} onChange={v => patch({ enabled: v })} />
            <ToggleRow label="Require Discord" desc="Buyers connect Discord before paying. The key is whitelisted to their Discord account." value={data.require_discord} onChange={v => patch({ require_discord: v })} />
          </div>
        </Card>

        {children}

        <TestModeCard preview_url={data.preview_url} live_with_sandbox={data.live_with_sandbox} reload={reload} />

        <Card>
          <div className="px-4 py-4">
            <CopyField label="Store page" value={data.store_url} hint="share this with buyers" />
          </div>
        </Card>

      </div>
    </StorefrontContext.Provider>
  )

}
