'use client'

// - Branding section — logo, store name and what the hub sells. these render as the lockup on the      - \\
// - public store page's painting; leaving everything blank keeps the plain painting.                    - \\

import { useCallback, useEffect, useState } from 'react'
import { csrf_fetch }                       from '@/lib/utils'
import { Card }                             from '@hui-component/card'
import { Button }                           from '@hui-component/button'
import { Input }                            from '@hui-component/input'
import { toast }                            from '@hui-component/toast'
import { useStorefront }                    from '../_context'

// - match the server caps in v3.store_manage / v3.store_logo. - \\
const __max_brand_chars = 48
const __max_logo_bytes  = 512 * 1024

/**
 * @description field label in the same rhythm as the store-link card — name first, muted hint inline.
 * @param {{ label: string; hint: string }} props
 * @returns {JSX.Element}
 */
function FieldLabel({ label, hint }: { label: string; hint: string }) {

  return (
    <p className="text-xs font-medium text-foreground/50">
      {label}<span className="font-normal text-foreground/30 ml-1.5">{hint}</span>
    </p>
  )

}

/**
 * @description hub branding editor. draft state is local — nothing is saved until Save is pressed.
 * @returns {JSX.Element}
 */
export default function BrandingSection() {

  const { data, busy, set_busy, reload, patch } = useStorefront()

  const [name,    set_name]    = useState(data.brand_name)
  const [product, set_product] = useState(data.brand_product)

  useEffect(() => { set_name(data.brand_name); set_product(data.brand_product) }, [data.brand_name, data.brand_product])

  const dirty = name !== data.brand_name || product !== data.brand_product

  const save = useCallback(async () => {
    set_busy(true)
    const ok = await patch({ brand_name: name, brand_product: product })
    set_busy(false)
    if (ok) toast.success('Saved')
  }, [name, product, patch, set_busy])

  const upload_logo = useCallback(async (file: File) => {
    if (file.size > __max_logo_bytes) { toast.danger('Image is too large (max 512 KB)'); return }
    set_busy(true)
    try {
      const body = new FormData()
      body.append('file', file)
      // - no Content-Type header: the browser must set the multipart boundary itself. - \\
      const res  = await csrf_fetch('/api/v3/store/manage/logo', { method: 'POST', body })
      const json = await res.json()
      if (!res.ok || !json.success) { toast.danger(json.error ?? 'Could not upload logo'); return }
      toast.success('Logo updated')
      reload()
    } catch { toast.danger('Something went wrong') }
    finally { set_busy(false) }
  }, [reload, set_busy])

  const clear_logo = useCallback(async () => {
    set_busy(true)
    try {
      const res  = await csrf_fetch('/api/v3/store/manage/logo', { method: 'DELETE' })
      const json = await res.json()
      if (!res.ok || !json.success) { toast.danger(json.error ?? 'Could not remove logo'); return }
      reload()
    } catch { toast.danger('Something went wrong') }
    finally { set_busy(false) }
  }, [reload, set_busy])

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium text-foreground/70">Branding</h3>
      <Card>
        <div className="px-4 py-4 space-y-3.5">

          {/* - one label + inline hint per row, same rhythm as the store-link card below. - */}
          <div className="space-y-1.5">
            <FieldLabel label="Logo" hint="PNG, JPEG or WebP · max 512 KB · square looks best" />
            <div className="flex items-center gap-3">
              {data.brand_logo_url
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={data.brand_logo_url} alt="" className="w-11 h-11 shrink-0 rounded-xl object-cover border border-foreground/10" />
                : <div className="w-11 h-11 shrink-0 rounded-xl bg-foreground/[0.04] border border-foreground/10 grid place-items-center text-[10px] text-foreground/30">Logo</div>}
              <div className="flex flex-wrap gap-2">
                <label>
                  <input
                    type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
                    onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload_logo(f) }}
                  />
                  <Button variant="secondary" size="sm" isDisabled={busy} onPress={e => (e.target as HTMLElement).closest('label')?.querySelector('input')?.click()}>
                    {data.brand_logo_url ? 'Replace logo' : 'Upload logo'}
                  </Button>
                </label>
                {data.brand_logo_url && <Button variant="ghost" size="sm" isDisabled={busy} onPress={clear_logo}>Remove</Button>}
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <FieldLabel label="Store name" hint="replaces the Lua Aegis lockup on your store page" />
            <Input value={name} maxLength={__max_brand_chars} onChange={e => set_name(e.target.value)} placeholder="Luna Hub" className="bg-foreground/[0.04] w-full" />
          </div>

          <div className="space-y-1.5">
            <FieldLabel label="What you sell" hint="the line under your store name" />
            <Input value={product} maxLength={__max_brand_chars} onChange={e => set_product(e.target.value)} placeholder="Premium" className="bg-foreground/[0.04] w-full" />
          </div>

          <div className="flex justify-end gap-2 pt-0.5">
            {dirty && <Button variant="ghost" size="sm" isDisabled={busy} onPress={() => { set_name(data.brand_name); set_product(data.brand_product) }}>Discard</Button>}
            <Button variant="secondary" size="sm" isDisabled={busy || !dirty} onPress={save}>Save</Button>
          </div>

        </div>
      </Card>
    </div>
  )

}
