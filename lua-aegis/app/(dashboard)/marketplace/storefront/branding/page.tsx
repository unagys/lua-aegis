'use client'

// - Branding section — logo, store name and what the hub sells. these render as the lockup on the      - \\
// - public store page's painting; leaving everything blank keeps the plain painting.                    - \\

import { useCallback, useEffect, useState } from 'react'
import { csrf_fetch }                       from '@/lib/utils'
import { public_asset_path }                from '@/lib/public_asset_encoding'
import { downscale_image }                  from '@/lib/image_downscale'
import { GalleryAdd, GalleryEdit, Restart } from '@solar-icons/react'
import { Card }                             from '@hui-component/card'
import { Button }                           from '@hui-component/button'
import { Tooltip }                          from '@hui-component/tooltip'
import { toast }                            from '@hui-component/toast'
import { useStorefront }                    from '../_context'

// - match the server caps in v3.store_manage / v3.store_logo / v3.store_banner. - \\
const __max_brand_chars  = 48
const __max_logo_bytes   = 2 * 1024 * 1024
const __max_banner_bytes = 2 * 1024 * 1024
// - the painting is never rendered wider than a half-screen hero, so anything past 2048px is bytes the - \\
// - buyer downloads and never sees. the browser shrinks to this before the size check runs.             - \\
const __banner_max_width = 2048
// - the logo renders at 40px in the lockup, so 512px covers every retina density with room to spare. - \\
const __logo_max_width   = 512

// - the painting art and the no-logo stand-in both mirror app/store/_store_shell.tsx, so the preview - \\
// - shows the same lockup the buyer gets rather than an approximation of it.                         - \\
const __painting_art   = public_asset_path('/assets/content/reward.bg.png')
const __fallback_logo  = public_asset_path('/assets/avatar/template/2.png')

// - the editable text sits directly on the painting, so it carries the buyer-side type scale and drops - \\
// - every input chrome. no ring and no focus wash: the caret alone marks focus, which keeps the preview - \\
// - readable as a preview rather than as a form.                                                        - \\
const __on_art_input = 'w-full bg-transparent border-0 outline-none cursor-text caret-white selection:bg-white/25 placeholder:text-white/35'

/**
 * @description the branding editor itself — a live mirror of the store page's painting that is edited in
 *   place. the owner types the name onto the art and swaps the logo/banner from the same surface, so the
 *   preview and the form are one object rather than a picture above a set of fields.
 * @param {{ name: string; product: string; logo_url: string | null; banner_url: string | null;
 *   busy: boolean; on_name: (v: string) => void; on_product: (v: string) => void;
 *   on_logo: (f: File) => void; on_banner: (f: File) => void;
 *   clear_logo: () => void; clear_banner: () => void }} props
 * @returns {JSX.Element}
 */
function BrandCanvas({
  name, product, logo_url, banner_url, busy,
  on_name, on_product, on_logo, on_banner, clear_logo, clear_banner,
}: {
  name        : string
  product     : string
  logo_url    : string | null
  banner_url  : string | null
  busy        : boolean
  on_name     : (v: string) => void
  on_product  : (v: string) => void
  on_logo     : (f: File) => void
  on_banner   : (f: File) => void
  clear_logo  : () => void
  clear_banner: () => void
}) {

  return (
    <div className="relative isolate overflow-hidden rounded-2xl border border-foreground/10 aspect-[16/9] sm:aspect-[2/1] lg:aspect-[64/25]">
      {/* - plain <img>: same reason as the buyer shell — a per-seller R2 path needs no next/image entry. - */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={banner_url || __painting_art} alt="" className="absolute inset-0 h-full w-full object-cover" />
      <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-black/10 to-transparent" />

      {/* - banner controls ride the top corner so they never sit over the lockup being edited. icon-only - */}
      {/* - keeps the art readable; the tooltip carries the label a text button would have shown.          - */}
      <div className="absolute right-3 top-3 z-20 flex gap-2">
        <label>
          <input
            type="file" accept="image/png,image/jpeg,image/webp" className="hidden" disabled={busy}
            onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) on_banner(f) }}
          />
          <Tooltip>
            <Tooltip.Trigger>
              <Button
                isIconOnly variant="secondary" size="sm" isDisabled={busy}
                aria-label={banner_url ? 'Replace banner' : 'Upload banner'}
                onPress={e => (e.target as HTMLElement).closest('label')?.querySelector('input')?.click()}
              >
                {banner_url
                  ? <GalleryEdit size={15} color="currentColor" />
                  : <GalleryAdd  size={15} color="currentColor" />}
              </Button>
            </Tooltip.Trigger>
            <Tooltip.Content>{banner_url ? 'Replace banner' : 'Upload banner'}</Tooltip.Content>
          </Tooltip>
        </label>
        {banner_url && (
          <Tooltip>
            <Tooltip.Trigger>
              <Button isIconOnly variant="ghost" size="sm" isDisabled={busy} aria-label="Reset banner" onPress={clear_banner}>
                <Restart size={15} color="currentColor" />
              </Button>
            </Tooltip.Trigger>
            <Tooltip.Content>Reset banner</Tooltip.Content>
          </Tooltip>
        )}
      </div>

      <div className="relative z-10 flex h-full flex-col justify-end p-4 sm:p-5 sm:pb-6">
        <span className="flex flex-col gap-2 text-white">
          <span className="flex items-center gap-2.5">
            {/* - the logo doubles as its own file picker: clicking the thing you want to change is the - */}
            {/* - shortest path, and the hover ring is what says it is clickable.                       - */}
            <label className="group relative shrink-0 cursor-pointer">
              <input
                type="file" accept="image/png,image/jpeg,image/webp" className="hidden" disabled={busy}
                onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) on_logo(f) }}
              />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={logo_url || __fallback_logo} alt="Store logo — click to change"
                className="h-10 w-10 rounded-full object-cover ring-1 ring-white/20 shadow-[0_2px_18px_rgba(0,0,0,0.35)] transition-[opacity,box-shadow] group-hover:opacity-80 group-hover:ring-white/60"
              />
            </label>
            <input
              value={name} maxLength={__max_brand_chars} disabled={busy}
              onChange={e => on_name(e.target.value)}
              aria-label="Store name" placeholder="Your store name"
              className={`${__on_art_input} text-[26px] leading-[1.25] tracking-[-1.2px]`}
            />
          </span>
          <input
            value={product} maxLength={__max_brand_chars} disabled={busy}
            onChange={e => on_product(e.target.value)}
            aria-label="What you sell" placeholder="What you sell"
            className={`${__on_art_input} text-[14px] leading-[1.6] font-normal text-white/70`}
          />
          {logo_url && (
            <button
              type="button" disabled={busy} onClick={clear_logo}
              className="mt-0.5 self-start text-[11px] text-white/50 underline-offset-4 hover:text-white/80 hover:underline disabled:opacity-50"
            >
              Remove logo
            </button>
          )}
        </span>
      </div>
    </div>
  )

}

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
    set_busy(true)
    try {
      // - shrink first, same as the banner: the logo is displayed tiny, so a full-res source is all - \\
      // - waste. this is also what keeps a phone screenshot from bouncing off the cap.               - \\
      const shrunk = await downscale_image(file, __logo_max_width, __max_logo_bytes)
      if (shrunk.size > __max_logo_bytes) { toast.danger('Image is too large (max 2 MB)'); return }

      const body = new FormData()
      body.append('file', shrunk)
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

  const upload_banner = useCallback(async (file: File) => {
    set_busy(true)
    try {
      // - shrink first: a phone screenshot is routinely past 2 MB and would bounce off the cap as-is. - \\
      const shrunk = await downscale_image(file, __banner_max_width, __max_banner_bytes)
      if (shrunk.size > __max_banner_bytes) { toast.danger('Image is too large (max 2 MB)'); return }

      const body = new FormData()
      body.append('file', shrunk)
      // - no Content-Type header: the browser must set the multipart boundary itself. - \\
      const res  = await csrf_fetch('/api/v3/store/manage/banner', { method: 'POST', body })
      const json = await res.json()
      if (!res.ok || !json.success) { toast.danger(json.error ?? 'Could not upload banner'); return }
      toast.success('Banner updated')
      reload()
    } catch { toast.danger('Something went wrong') }
    finally { set_busy(false) }
  }, [reload, set_busy])

  const clear_banner = useCallback(async () => {
    set_busy(true)
    try {
      const res  = await csrf_fetch('/api/v3/store/manage/banner', { method: 'DELETE' })
      const json = await res.json()
      if (!res.ok || !json.success) { toast.danger(json.error ?? 'Could not remove banner'); return }
      reload()
    } catch { toast.danger('Something went wrong') }
    finally { set_busy(false) }
  }, [reload, set_busy])

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium text-foreground/70">Branding</h3>
      <Card>
        <div className="px-4 py-4 space-y-3.5">

          {/* - the draft values feed the canvas, so it tracks typing rather than the last saved state. - */}
          <div className="space-y-1.5">
            <FieldLabel label="Store page" hint="edit your lockup right on the painting" />
            <BrandCanvas
              name={name} product={product}
              logo_url={data.brand_logo_url} banner_url={data.brand_banner_url}
              busy={busy}
              on_name={set_name} on_product={set_product}
              on_logo={upload_logo} on_banner={upload_banner}
              clear_logo={clear_logo} clear_banner={clear_banner}
            />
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
