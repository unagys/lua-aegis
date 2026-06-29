'use client'

// - avatar editor — a single shared crop+zoom modal driven by a context provider. mount the provider  - \\
// - once near the dashboard root; any descendant calls useAvatarEditor().open() (the settings profile  - \\
// - card + the clickable sidebar / settings heroes) to launch it. the crop is hand-rolled (drag to pan - \\
// - + a zoom slider → a 256² webp via canvas), so there's no image-crop dependency. on save it POSTs   - \\
// - the cropped blob to /api/v3/me/avatar and refreshes the session so every hero repaints live.        - \\

import { createContext, useContext, useState,
         useRef, useCallback, useEffect, useMemo } from 'react'
import { AppModal, useOverlayState }   from '@hui-component/modal'
import { Button, LoadingButton }       from '@hui-component/button'
import { useSession }                  from '@/components/layout/topbar'
import { csrf_fetch, cn }              from '@/lib/utils'
import { GalleryMinimalistic,
         MagniferZoomIn,
         TrashBinMinimalistic }        from '@solar-icons/react'

// - display size of the square crop viewport (px) and the exported avatar size (px). the viewport is - \\
// - what the user drags inside; the visible square is mapped 1:1 onto the output canvas at save time.  - \\
const __viewport_px = 288
const __output_px   = 256
// - webp quality for the exported avatar. 0.8 keeps a 256² image visually clean at the sizes avatars  - \\
// - actually render (≤64px) while roughly halving the bytes vs 0.9+ — keeps R2 storage lean.           - \\
const __webp_quality = 0.8
const __min_zoom    = 1
const __max_zoom    = 3
// - cap the SOURCE file (pre-crop) so a huge image can't exhaust memory while decoding. - \\
const __max_source_bytes  = 10 * 1024 * 1024
const __accept_attr       = 'image/png,image/jpeg,image/webp'
const __accept_client_set = new Set(['image/png', 'image/jpeg', 'image/webp'])

// !!! CONTEXT !!! \\

interface avatar_editor_value {
  open: () => void
}

const AvatarEditorContext = createContext<avatar_editor_value>({ open: () => {} })

/**
 * @description open the shared avatar-edit modal from any descendant of AvatarEditProvider.
 * @returns {avatar_editor_value}
 */
export function useAvatarEditor(): avatar_editor_value {

  return useContext(AvatarEditorContext)

}

/**
 * @description mounts the shared avatar-edit modal once and exposes open() via context. place inside the
 *   dashboard layout (within the session provider) so the modal can refresh the session on save.
 * @param {{ children: React.ReactNode }} props
 * @returns {JSX.Element}
 */
export function AvatarEditProvider({ children }: { children: React.ReactNode }) {

  const state = useOverlayState()
  const value = useMemo(() => ({ open: state.open }), [state.open])

  return (
    <AvatarEditorContext.Provider value={value}>
      {children}
      <AvatarEditModal state={state} />
    </AvatarEditorContext.Provider>
  )

}

// !!! MODAL !!! \\

interface drag_origin {
  px: number
  py: number
  ox: number
  oy: number
}

/**
 * @description the crop+zoom modal. idle phase previews the current avatar; picking a file switches to
 *   the crop phase (drag to reposition, slider to zoom). save exports the visible square to a webp blob
 *   and uploads it; remove reverts to the discord / default avatar.
 * @param {{ state: ReturnType<typeof useOverlayState> }} props
 * @returns {JSX.Element}
 */
function AvatarEditModal({ state }: { state: ReturnType<typeof useOverlayState> }) {

  const { user, refresh_user } = useSession()

  const [phase,  set_phase]  = useState<'idle' | 'crop'>('idle')
  const [src,    set_src]    = useState<string | null>(null)
  const [nat,    set_nat]    = useState<{ w: number; h: number } | null>(null)
  const [zoom,   set_zoom]   = useState(1)
  const [offset, set_offset] = useState({ x: 0, y: 0 })
  const [busy,   set_busy]   = useState(false)
  const [error,  set_error]  = useState<string | null>(null)

  const img_ref   = useRef<HTMLImageElement | null>(null)
  const drag_ref  = useRef<drag_origin | null>(null)
  const input_ref = useRef<HTMLInputElement | null>(null)

  // - a custom avatar is the only thing "Remove" can revert; discord / default urls aren't removable. - \\
  const has_custom    = !!user?.avatar_url && user.avatar_url.startsWith('/avatars/')
  const current_avatar = user?.avatar_url ?? null

  // - cover-fit baseline scale: the shorter image side exactly fills the viewport at zoom 1. - \\
  const base = useMemo(() => (nat ? __viewport_px / Math.min(nat.w, nat.h) : 1), [nat])
  const dims = useMemo(() => {
    if (!nat) return { w: __viewport_px, h: __viewport_px }
    return { w: nat.w * base * zoom, h: nat.h * base * zoom }
  }, [nat, base, zoom])

  // - clamp an offset so the image always fully covers the viewport (no transparent gaps at the edges). - \\
  const clamp_offset = useCallback((next: { x: number; y: number }, d: { w: number; h: number }) => ({
    x: Math.min(0, Math.max(__viewport_px - d.w, next.x)),
    y: Math.min(0, Math.max(__viewport_px - d.h, next.y)),
  }), [])

  // - free every object url + reset transient state when the modal closes. - \\
  const reset = useCallback(() => {
    set_phase('idle')
    set_zoom(1)
    set_offset({ x: 0, y: 0 })
    set_nat(null)
    set_error(null)
    set_busy(false)
    set_src(prev => { if (prev) URL.revokeObjectURL(prev); return null })
  }, [])

  useEffect(() => {
    if (!state.isOpen) reset()
  }, [state.isOpen, reset])

  // - revoke the object url on unmount as a safety net. - \\
  useEffect(() => () => { if (src) URL.revokeObjectURL(src) }, [src])

  const on_pick = (e: React.ChangeEvent<HTMLInputElement>) => {

    const file = e.target.files?.[0]
    e.target.value = ''                       // - allow re-picking the same file later - \\
    if (!file) return
    if (!__accept_client_set.has(file.type)) { set_error('Use a PNG, JPEG or WebP image'); return }
    if (file.size > __max_source_bytes)      { set_error('Image is too large (max 10 MB)'); return }

    set_error(null)
    set_src(prev => { if (prev) URL.revokeObjectURL(prev); return URL.createObjectURL(file) })
    set_zoom(1)
    set_phase('crop')

  }

  // - once the picked image decodes, capture its natural size + center it in the viewport. - \\
  const on_img_load = () => {

    const el = img_ref.current
    if (!el) return
    const w = el.naturalWidth
    const h = el.naturalHeight
    const b = __viewport_px / Math.min(w, h)
    const dw = w * b
    const dh = h * b
    set_nat({ w, h })
    set_offset({ x: (__viewport_px - dw) / 2, y: (__viewport_px - dh) / 2 })

  }

  const on_pointer_down = (e: React.PointerEvent) => {
    if (phase !== 'crop') return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag_ref.current = { px: e.clientX, py: e.clientY, ox: offset.x, oy: offset.y }
  }

  const on_pointer_move = (e: React.PointerEvent) => {
    const d = drag_ref.current
    if (!d) return
    set_offset(clamp_offset({ x: d.ox + (e.clientX - d.px), y: d.oy + (e.clientY - d.py) }, dims))
  }

  const on_pointer_up = (e: React.PointerEvent) => {
    drag_ref.current = null
    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* pointer already gone */ }
  }

  // - zoom around the viewport centre so the framed subject stays put while scaling. - \\
  const on_zoom = (next_zoom: number) => {
    if (!nat) { set_zoom(next_zoom); return }
    const eff_old = base * zoom
    const cx = (__viewport_px / 2 - offset.x) / eff_old
    const cy = (__viewport_px / 2 - offset.y) / eff_old
    const eff_new = base * next_zoom
    const d = { w: nat.w * eff_new, h: nat.h * eff_new }
    set_zoom(next_zoom)
    set_offset(clamp_offset({ x: __viewport_px / 2 - cx * eff_new, y: __viewport_px / 2 - cy * eff_new }, d))
  }

  const handle_close = () => {
    if (busy) return
    state.close()
  }

  // - render the visible viewport square into a 256² canvas and hand back a webp blob. - \\
  const export_blob = async (): Promise<Blob | null> => {

    const el = img_ref.current
    if (!el || !nat) return null
    const eff      = base * zoom
    const src_size = __viewport_px / eff
    const src_x    = -offset.x / eff
    const src_y    = -offset.y / eff

    const canvas = document.createElement('canvas')
    canvas.width  = __output_px
    canvas.height = __output_px
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(el, src_x, src_y, src_size, src_size, 0, 0, __output_px, __output_px)

    return new Promise(resolve => canvas.toBlob(resolve, 'image/webp', __webp_quality))

  }

  const handle_save = async () => {

    if (phase !== 'crop' || busy) return
    set_busy(true)
    set_error(null)
    try {
      const blob = await export_blob()
      if (!blob) { set_error('Could not process that image'); set_busy(false); return }

      const fd = new FormData()
      fd.append('file', blob, 'avatar.webp')
      const res  = await csrf_fetch('/api/v3/me/avatar', { method: 'POST', body: fd })
      const json = await res.json().catch(() => null)
      if (!res.ok) { set_error(json?.error ?? 'Could not save your avatar'); set_busy(false); return }

      await refresh_user()
      state.close()
    } catch {
      set_error('Network error — please try again')
      set_busy(false)
    }

  }

  const handle_remove = async () => {

    if (busy || !has_custom) return
    set_busy(true)
    set_error(null)
    try {
      const res  = await csrf_fetch('/api/v3/me/avatar', { method: 'DELETE' })
      const json = await res.json().catch(() => null)
      if (!res.ok) { set_error(json?.error ?? 'Could not remove your avatar'); set_busy(false); return }

      await refresh_user()
      state.close()
    } catch {
      set_error('Network error — please try again')
      set_busy(false)
    }

  }

  return (
    <AppModal
      state={state}
      title="Edit avatar"
      size ="sm"
      footer={
        <>
          {has_custom && (
            <Button variant="ghost" className="mr-auto !text-danger" isDisabled={busy} onPress={handle_remove}>
              <TrashBinMinimalistic size={15} color="currentColor" weight="Bold" />
              Remove
            </Button>
          )}
          <Button variant="secondary" isDisabled={busy} onPress={handle_close}>Cancel</Button>
          <LoadingButton variant="primary" is_pending={busy} isDisabled={busy || phase !== 'crop'} onPress={handle_save}>
            Save
          </LoadingButton>
        </>
      }
    >
      <div className="flex flex-col items-center gap-4 py-1">

        {/* - crop viewport — square, rounded to preview the squircle the app renders. - */}
        <div
          className={cn(
            'relative overflow-hidden rounded-2xl bg-foreground/[0.06] border border-border/60 select-none',
            phase === 'crop' ? 'cursor-grab active:cursor-grabbing touch-none' : '',
          )}
          style={{ width: __viewport_px, height: __viewport_px }}
          onPointerDown={on_pointer_down}
          onPointerMove={on_pointer_move}
          onPointerUp  ={on_pointer_up}
        >
          {phase === 'crop' && src ? (
            <img
              ref      ={img_ref}
              src      ={src}
              alt      ="Crop preview"
              onLoad   ={on_img_load}
              draggable={false}
              className="absolute will-change-transform pointer-events-none max-w-none"
              style={{ width: dims.w, height: dims.h, left: offset.x, top: offset.y }}
            />
          ) : current_avatar ? (
            <img src={current_avatar} alt="Current avatar" className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-foreground/30 text-4xl font-medium">
              {user?.username?.[0]?.toUpperCase() ?? '?'}
            </div>
          )}

          {/* - subtle inner ring to read the crop edge against busy images. - */}
          <div className="pointer-events-none absolute inset-0 rounded-2xl ring-1 ring-inset ring-white/10" />
        </div>

        {/* - zoom slider — only while cropping. - */}
        {phase === 'crop' && (
          <div className="flex items-center gap-2.5 w-full px-1">
            <MagniferZoomIn size={15} color="currentColor" weight="Bold" className="text-foreground/35 shrink-0" />
            <input
              type ="range"
              min  ={__min_zoom}
              max  ={__max_zoom}
              step ={0.01}
              value={zoom}
              onChange={e => on_zoom(Number(e.target.value))}
              aria-label="Zoom"
              className="w-full accent-foreground/80 cursor-pointer"
            />
          </div>
        )}

        {error && (
          <p className="text-[12px] text-danger/80 text-center w-full">{error}</p>
        )}

        {/* - choose / change file - */}
        <input ref={input_ref} type="file" accept={__accept_attr} onChange={on_pick} className="hidden" />
        <Button variant="secondary" className="w-full" isDisabled={busy} onPress={() => input_ref.current?.click()}>
          <GalleryMinimalistic size={15} color="currentColor" weight="Bold" />
          {phase === 'crop' ? 'Choose a different photo' : 'Choose a photo'}
        </Button>

        <p className="text-[11px] text-foreground/30 text-center leading-relaxed">
          Drag to reposition, then save. PNG, JPEG or WebP — up to 10 MB.
        </p>

      </div>
    </AppModal>
  )

}
