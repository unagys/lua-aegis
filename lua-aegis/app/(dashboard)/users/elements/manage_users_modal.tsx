'use client'

// - project-level manage modal — bulk key generate, export, import, and mass tools.        - \\
// - shell layout mirrors UserDetailModal: HuiModal primitives, custom header, tabbed body.   - \\
// - inputs use the themed HUI <Input> (bg-foreground/[0.06]) so fields read as real form controls, - \\
// - not the transparent inline rows used by UserDetailModal's Manage tab.                     - \\
import { useEffect, useRef, useState,
         type ReactNode }                 from 'react'
import { Modal as HuiModal,
         useOverlayState }                from '@hui-component/modal'
import { Button }                         from '@hui-component/button'
import { Input }                          from '@hui-component/input'
import { toast }                          from '@hui-component/toast'
import { Xmark }                          from '@gravity-ui/icons'
import { AddCircle,
         Calendar,
         ClockCircle,
         DocumentText,
         DownloadMinimalistic,
         Key,
         PenNewSquare,
         RefreshCircle,
         Snowflake,
         Play,
         UserRounded }                    from '@solar-icons/react'
import { Select, ListBox }                from '@hui-component/select'
import { cn,
         csrf_fetch }                     from '@/lib/utils'

// !!! TYPES !!! \\

export interface manage_users_modal_project {
  uuid: string
  name: string
}

export interface manage_users_modal_props {
  state       : ReturnType<typeof useOverlayState>
  project     : manage_users_modal_project | null
  // - fired AFTER any successful mass-mutation (generate / import / compensate). parent uses this to     - \\
  // - refetch the project's user table so new rows show up immediately. previously: parent never knew    - \\
  // - the modal succeeded → table stuck 60s sampai cache expire. callers MAY omit (no-op) buat case lain. - \\
  on_completed?: () => void
}

type manage_tab = 'generate' | 'export' | 'import' | 'tools'

// - sentinel ids used inside the Import-tab mapping dropdowns. unicode brackets keep them from   - \\
// - colliding with any real JSON key name a user might import.                                    - \\
// -   __SENTINEL_SKIP — optional fields (note / expire). represents "(don't map / leave empty)". - \\
// -   __SENTINEL_PICK — discord_id placeholder before the user has chosen anything. selecting     - \\
// -                    this leaves submit disabled because discord_id is required for every entry. - \\
const __SENTINEL_SKIP = '⟨skip⟩'
const __SENTINEL_PICK = '⟨pick⟩'

// - max file size for the JSON import — matches the previous multipart upper bound. - \\
const __IMPORT_MAX_BYTES = 5 * 1024 * 1024
// - max rows the backend will accept in one shot (matches __max_import in the controller). - \\
const __IMPORT_MAX_ROWS  = 50_000

// !!! ANIMATED TAB CONTENT !!! \\

/**
 * @description wraps tab content with a height transition driven by ResizeObserver — when the user
 *   switches tabs, the modal smoothly resizes to fit the new section instead of snapping. mirrors
 *   the helper used inside UserDetailModal so both modals feel identical on tab change.
 *
 *   the wrapper persists across tab changes (no `key` prop) — children swap via conditional render
 *   inside, ResizeObserver picks up the new inner height, and the outer transitions from old → new
 *   pixel height. adding `key={tab}` here would force a remount, reset `height` to null on every
 *   switch, and the brief `auto` frame visually drops the body to zero before the next paint.
 * @param {{ children: ReactNode; tab_key: string }} props - tab_key kept for parent-side memoisation hints, unused here
 * @returns {JSX.Element}
 */
function AnimatedTabContent({ children }: { children: ReactNode; tab_key: string }) {

  const inner_ref            = useRef<HTMLDivElement>(null)
  const [height, set_height] = useState<number | null>(null)

  useEffect(() => {

    const el = inner_ref.current
    if (!el) return

    const ro = new ResizeObserver(entries => {
      const h = entries[0]?.contentRect.height
      if (h == null) return
      set_height(h)
    })

    ro.observe(el)
    return () => ro.disconnect()

  }, [])

  return (
    <div
      className="overflow-hidden min-h-0"
      style    ={{
        height    : height !== null ? `${height}px` : 'auto',
        transition: 'height 280ms cubic-bezier(0.4, 0, 0.2, 1)',
      }}
    >
      <div
        ref      ={inner_ref}
        className="overflow-y-auto"
        style    ={{ maxHeight: 'min(400px, calc(100dvh - 280px))' }}
      >
        {children}
      </div>
    </div>
  )

}

// !!! MANAGE USERS MODAL !!! \\

/**
 * @description project-level manage modal. owns its own form state for every tab + handles all
 *   /api/v3/projects/.../users/* mutations. parent only passes the overlay state + the target
 *   project; on close every form input is reset to its initial empty state so the next open
 *   doesn't bleed values from a different project.
 * @param {manage_users_modal_props} props
 * @returns {JSX.Element}
 */
export function ManageUsersModal({ state, project, on_completed }: manage_users_modal_props) {

  const [tab, set_tab] = useState<manage_tab>('generate')

  // - generate form - \\
  const [gen_amount,  set_gen_amount]  = useState('')
  const [gen_days,    set_gen_days]    = useState('')
  const [gen_note,    set_gen_note]    = useState('')
  const [gen_loading, set_gen_loading] = useState(false)

  // - export action loading flag, scoped per format - \\
  const [dl_loading, set_dl_loading] = useState<'txt' | 'json' | null>(null)

  // - import form: two-step wizard. step 1 = pick file, step 2 = map JSON fields → destination cols. - \\
  // - import_rows holds the parsed array so the preview re-renders when mapping dropdowns change.    - \\
  const [import_file,    set_import_file]    = useState<File | null>(null)
  const [import_rows,    set_import_rows]    = useState<Record<string, unknown>[]>([])
  const [import_fields,  set_import_fields]  = useState<string[]>([])
  const [import_loading, set_import_loading] = useState(false)
  const [parse_error,    set_parse_error]    = useState<string | null>(null)
  // - per-destination mapping; value is either a JSON field name from import_fields or a sentinel: - \\
  // -   __SENTINEL_PICK — discord_id only, "(pick a field)" placeholder. submit stays disabled.    - \\
  // -   __SENTINEL_SKIP — optional fields (note / expire), "(don't map)".                          - \\
  // - the License-key dropdown is gone — every imported row gets a fresh server-generated key,     - \\
  // - because only lua-aegis can mint the 32-char [a-zA-Z]{32} format we accept.                    - \\
  const [map_discord_id,  set_map_discord_id]  = useState<string>(__SENTINEL_PICK)
  const [map_note,        set_map_note]        = useState<string>(__SENTINEL_SKIP)
  const [map_expire_days, set_map_expire_days] = useState<string>(__SENTINEL_SKIP)
  const [map_expire_unix, set_map_expire_unix] = useState<string>(__SENTINEL_SKIP)
  const import_ref = useRef<HTMLInputElement>(null)

  // - tools form - \\
  const [comp_days,          set_comp_days]          = useState('')
  const [comp_loading,       set_comp_loading]       = useState(false)
  const [reset_hwid_loading, set_reset_hwid_loading] = useState(false)
  const [freeze_loading,     set_freeze_loading]     = useState<'freeze' | 'unfreeze' | null>(null)

  // - reset every form back to blank when the modal reopens. wizard mapping state also resets so a   - \\
  // - second open on a different project doesn't accidentally apply the previous file's field map.   - \\
  useEffect(() => {
    if (!state.isOpen) return
    set_tab('generate')
    set_gen_amount('')
    set_gen_days('')
    set_gen_note('')
    set_import_file(null)
    set_import_rows([])
    set_import_fields([])
    set_parse_error(null)
    set_map_discord_id(__SENTINEL_PICK)
    set_map_note(__SENTINEL_SKIP)
    set_map_expire_days(__SENTINEL_SKIP)
    set_map_expire_unix(__SENTINEL_SKIP)
    set_comp_days('')
  }, [state.isOpen, project?.uuid])

  // - mass generate keys - \\
  const handle_generate = async () => {

    if (!project || !gen_amount) return
    set_gen_loading(true)
    try {
      const res  = await csrf_fetch(`/api/v3/projects/${project.uuid}/users/keys/mass_generate`, {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({
          amount: Number(gen_amount),
          days  : gen_days ? Number(gen_days) : undefined,
          note  : gen_note || undefined,
        }),
      })
      const json = await res.json()
      if (!json.success) { toast.danger(json.error ?? 'Failed to generate keys'); return }
      toast.success(`${gen_amount} keys generated`)
      set_gen_amount('')
      set_gen_days('')
      set_gen_note('')
      on_completed?.()
    } catch {
      toast.danger('Network error')
    } finally {
      set_gen_loading(false)
    }

  }

  // - download keys as txt or json - \\
  const handle_download_keys = async (format: 'txt' | 'json') => {

    if (!project) return
    set_dl_loading(format)
    try {
      const res = await csrf_fetch(`/api/v3/projects/${project.uuid}/users/keys/export?format=${format}`)
      if (!res.ok) { toast.danger('Download failed'); return }
      const blob = await res.blob()
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      a.download = `keys_${project.name}.${format}`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      toast.danger('Network error')
    } finally {
      set_dl_loading(null)
    }

  }

  // - parse a freshly-picked file. validates size + JSON shape, extracts the union of top-level    - \\
  // - keys across rows to populate the mapping dropdowns, and auto-picks common field names so the - \\
  // - lua-aegis-exported format is a one-click import.                                              - \\
  const __handle_file_pick = async (file: File | null) => {

    set_import_file(file)
    set_import_rows([])
    set_import_fields([])
    set_parse_error(null)
    set_map_discord_id(__SENTINEL_PICK)
    set_map_note(__SENTINEL_SKIP)
    set_map_expire_days(__SENTINEL_SKIP)
    set_map_expire_unix(__SENTINEL_SKIP)

    if (!file) return
    if (file.size > __IMPORT_MAX_BYTES) { set_parse_error('File too large (max 5 MB)'); return }

    let text: string
    try { text = await file.text() } catch { set_parse_error('Failed to read file'); return }

    let json: unknown
    try { json = JSON.parse(text) } catch { set_parse_error('Not valid JSON'); return }
    if (!Array.isArray(json) || json.length === 0) {
      set_parse_error('JSON must be a non-empty array'); return
    }
    if (json.length > __IMPORT_MAX_ROWS) {
      set_parse_error(`Too many rows (max ${__IMPORT_MAX_ROWS.toLocaleString()})`); return
    }

    const __rows = json.filter((r): r is Record<string, unknown> =>
      typeof r === 'object' && r !== null && !Array.isArray(r),
    )
    if (__rows.length === 0) { set_parse_error('JSON array must contain row objects'); return }

    const __keys = Array.from(new Set(__rows.flatMap(r => Object.keys(r)))).sort()
    set_import_rows(__rows)
    set_import_fields(__keys)

    // - auto-pick common destinations when the source uses lua-aegis canonical names. user_key is - \\
    // - no longer mapped (keys are server-only). each remaining field is independent.              - \\
    if (__keys.includes('discord_id'))  set_map_discord_id( 'discord_id')
    if (__keys.includes('note'))        set_map_note(       'note')
    if (__keys.includes('key_days'))    set_map_expire_days('key_days')
    if (__keys.includes('auth_expire')) set_map_expire_unix('auth_expire')

  }

  // - submit: every row must carry a valid discord_id; rows without one are filtered client-side  - \\
  // - and reported in the toast so the user knows what was skipped. POSTs JSON, server validates  - \\
  // - again with zod and inserts via users_redeem_batch.                                            - \\
  const handle_import = async () => {

    if (!project || import_rows.length === 0)             return
    if (map_discord_id === __SENTINEL_PICK)               return
    set_import_loading(true)
    try {
      const __now_s = Math.floor(Date.now() / 1000)

      // - read a row's mapped value, returning undefined for sentinel selections - \\
      const __pick = (row: Record<string, unknown>, src: string): unknown =>
        src === __SENTINEL_SKIP || src === __SENTINEL_PICK ? undefined : row[src]

      // - resolve absolute key_expire from the two mapped sources. unix > now wins; else days*86400; - \\
      // - else perpetual (null). negative/missing values silently become perpetual.                  - \\
      const __resolve_expire = (days_raw: unknown, unix_raw: unknown): number | null => {
        const __unix = typeof unix_raw === 'number' ? unix_raw : Number(unix_raw)
        if (Number.isFinite(__unix) && __unix > __now_s) return Math.floor(__unix)
        const __days = typeof days_raw === 'number' ? days_raw : Number(days_raw)
        if (Number.isFinite(__days) && __days > 0)      return __now_s + Math.floor(__days) * 86400
        return null
      }

      const __as_str = (v: unknown): string | null => {
        if (v == null) return null
        if (typeof v === 'string') return v.trim() || null
        if (typeof v === 'number') return String(v)
        return null
      }

      const __DISCORD_ID_RE = /^\d{17,20}$/
      const __sanitize_discord_id = (v: string | null): string | null =>
        v != null && __DISCORD_ID_RE.test(v) ? v : null
      const __sanitize_note = (v: string | null): string =>
        (v ?? '').slice(0, 256)

      // - filter rows that lack a valid discord_id; those can't be imported now that discord_id is - \\
      // - mandatory. count them for the toast so the user knows what got dropped.                   - \\
      const __entries: { discord_id: string; note: string; key_expire: number | null }[] = []
      let __skipped = 0
      for (const r of import_rows) {
        const __did = __sanitize_discord_id(__as_str(__pick(r, map_discord_id)))
        if (!__did) { __skipped++; continue }
        __entries.push({
          discord_id: __did,
          note      : __sanitize_note(__as_str(__pick(r, map_note))),
          key_expire: __resolve_expire(__pick(r, map_expire_days), __pick(r, map_expire_unix)),
        })
      }

      if (__entries.length === 0) {
        toast.danger('No rows have a valid Discord ID — check the field mapping')
        return
      }

      const res  = await csrf_fetch(`/api/v3/projects/${project.uuid}/users/import`, {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ entries: __entries }),
      })
      const json = await res.json()
      if (!json.success) { toast.danger(json.error ?? 'Import failed'); return }

      // - controller response (post-refactor): { total_requested, total_generated, total_skipped,    - \\
      // - generated[], skipped[{ discord_id, reason }] }. previously read .imported which doesn't     - \\
      // - exist on this shape and always fell back to 0 — toast said "0 entries" even on success.     - \\
      // - merge two skip sources: __skipped = frontend CSV filter (rows without a valid Discord ID    - \\
      // - so we never even POSTed them), server total_skipped = dedupes / already-whitelisted /        - \\
      // - race-lost. user sees one consolidated count.                                                  - \\
      const { total_generated = 0, total_skipped = 0 } = (json.data ?? {}) as {
        total_generated?: number
        total_skipped  ?: number
      }
      const __all_skipped = __skipped + total_skipped
      const __total_rows  = __skipped + __entries.length
      toast.success(
        __all_skipped > 0
          ? `Imported ${total_generated} of ${__total_rows} entries · ${__all_skipped} skipped`
          : `Imported ${total_generated} entries`,
      )
      // - reset wizard so a follow-up import starts fresh - \\
      void __handle_file_pick(null)
      if (total_generated > 0) on_completed?.()
    } catch {
      toast.danger('Network error')
    } finally {
      set_import_loading(false)
    }

  }

  // - mass compensate days - \\
  const handle_compensate = async () => {

    if (!project || !comp_days) return
    set_comp_loading(true)
    try {
      const res  = await csrf_fetch(`/api/v3/projects/${project.uuid}/users/compensate`, {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ days: Number(comp_days) }),
      })
      const json = await res.json()
      if (!json.success) { toast.danger(json.error ?? 'Failed to compensate'); return }
      toast.success(`${comp_days} days added to all users`)
      set_comp_days('')
      on_completed?.()
    } catch {
      toast.danger('Network error')
    } finally {
      set_comp_loading(false)
    }

  }

  // - mass reset all hwids - \\
  const handle_reset_hwid = async () => {

    if (!project) return
    set_reset_hwid_loading(true)
    try {
      const res  = await csrf_fetch(`/api/v3/projects/${project.uuid}/users/reset-hwid`, { method: 'POST' })
      const json = await res.json()
      if (!json.success) { toast.danger(json.error ?? 'Failed to reset HWIDs'); return }
      toast.success('All HWIDs reset')
    } catch {
      toast.danger('Network error')
    } finally {
      set_reset_hwid_loading(false)
    }

  }

  // - project-wide freeze / unfreeze every key - \\
  const handle_freeze_all = async (frozen: boolean) => {

    if (!project) return
    set_freeze_loading(frozen ? 'freeze' : 'unfreeze')
    try {
      const res  = await csrf_fetch(`/api/v3/projects/${project.uuid}/users/freeze`, {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ all_in_project: true, frozen }),
      })
      const json = await res.json()
      if (!json.success) { toast.danger(json.error ?? `Failed to ${frozen ? 'freeze' : 'unfreeze'} keys`); return }
      const __n = json.data?.affected ?? 0
      toast.success(`${__n} key${__n === 1 ? '' : 's'} ${frozen ? 'frozen' : 'unfrozen'}`)
      on_completed?.()
    } catch {
      toast.danger('Network error')
    } finally {
      set_freeze_loading(null)
    }

  }

  // - tabs config used by the underline-style nav bar - \\
  const __tabs: { id: manage_tab; label: string }[] = [
    { id: 'generate', label: 'Generate' },
    { id: 'export',   label: 'Export'   },
    { id: 'import',   label: 'Import'   },
    { id: 'tools',    label: 'Tools'         },
  ]

  return (
    <HuiModal state={state}>
      <HuiModal.Backdrop isDismissable>
        <HuiModal.Container placement="center">
          <HuiModal.Dialog className="!p-0 overflow-hidden liquid-glass-border sm:!max-w-[520px] max-h-[calc(100dvh-2rem)] sm:max-h-[560px] flex flex-col">
            {project && (
              <div className="flex flex-col relative flex-1 min-h-0">

                {/* close button: absolute top-right, frosted-glass — matches UserDetailModal */}
                <Button
                  isIconOnly
                  variant   ="ghost"
                  size      ="sm"
                  aria-label="Close"
                  onPress   ={state.close}
                  className ="absolute top-3 right-3 z-20 bg-default/40 backdrop-blur-md hover:bg-default/65 liquid-glass-border"
                >
                  <Xmark />
                </Button>

                {/* header: title + description, pr-10 leaves room for the close button */}
                <div className="px-5 pt-5 pb-3">
                  <p className="text-[17px] font-normal text-foreground/95 truncate leading-tight pr-10" style={{ letterSpacing: '-0.2px' }}>
                    Manage — {project.name}
                  </p>
                  <p className="text-[12px] text-foreground/40 mt-0.5">
                    Keys, imports, and bulk actions
                  </p>
                </div>

                {/* tab bar: underline-style, scrolls horizontally on narrow viewports */}
                <div className="relative">
                  <div className="absolute bottom-0 inset-x-0 h-px bg-separator pointer-events-none" />
                  <div className="flex overflow-x-auto overflow-y-hidden scrollbar-hide px-4 gap-0.5">
                    {__tabs.map(({ id, label }) => (
                      <button
                        key      ={id}
                        onClick  ={() => set_tab(id)}
                        className={cn(
                          'relative text-[13px] px-4 py-2.5 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0',
                          'after:absolute after:bottom-0 after:inset-x-0 after:h-[1.5px] after:transition-colors',
                          tab === id
                            ? 'text-foreground/80 after:bg-foreground/60'
                            : 'text-foreground/35 after:bg-transparent hover:text-foreground/55',
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* tab body — AnimatedTabContent re-keys on `tab` so the modal smoothly resizes between tabs */}
                <AnimatedTabContent tab_key={tab}>
                  <div className="px-5 py-4">

                  {/* GENERATE — labeled HUI inputs stacked, then a single action row at the foot */}
                  {tab === 'generate' && (
                    <div className="space-y-4">

                      <div className="grid grid-cols-2 gap-3">

                        <div className="flex flex-col gap-1.5">
                          <label className="flex items-center gap-1.5 text-[11px] text-foreground/50">
                            <Key size={11} color="currentColor" weight="Bold" />
                            Amount
                          </label>
                          <Input
                            aria-label ="Number of keys to generate"
                            type       ="number"
                            placeholder="e.g. 10"
                            value      ={gen_amount}
                            onChange   ={e => set_gen_amount(e.target.value)}
                            className  ="bg-foreground/[0.06]"
                          />
                        </div>

                        <div className="flex flex-col gap-1.5">
                          <label className="flex items-center gap-1.5 text-[11px] text-foreground/50">
                            <ClockCircle size={11} color="currentColor" weight="Bold" />
                            Validity (days)
                          </label>
                          <Input
                            aria-label ="Key validity in days"
                            type       ="number"
                            placeholder="Perpetual if blank"
                            value      ={gen_days}
                            onChange   ={e => set_gen_days(e.target.value)}
                            className  ="bg-foreground/[0.06]"
                          />
                        </div>

                      </div>

                      <div className="flex flex-col gap-1.5">
                        <label className="flex items-center gap-1.5 text-[11px] text-foreground/50">
                          <PenNewSquare size={11} color="currentColor" weight="Bold" />
                          Batch note
                        </label>
                        <Input
                          aria-label ="Batch note"
                          placeholder="e.g. Batch 1 — April 2026"
                          value      ={gen_note}
                          onChange   ={e => set_gen_note(e.target.value)}
                          className  ="bg-foreground/[0.06]"
                        />
                      </div>

                      <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden">
                        <div className="px-4 py-3 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <AddCircle size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                            <div className="min-w-0">
                              <p className="text-[13px] text-foreground/85">Bulk generate</p>
                              <p className="text-[11px] text-foreground/40 truncate">Inserts into unused_keys</p>
                            </div>
                          </div>
                          <Button
                            variant   ="primary"
                            size      ="sm"
                            isDisabled={!gen_amount || gen_loading}
                            onPress   ={handle_generate}
                          >
                            {gen_loading ? 'Generating...' : 'Generate'}
                          </Button>
                        </div>
                      </div>

                      <p className="px-1 text-[11px] text-foreground/40 leading-relaxed">
                        Per-account cap is 1000 unclaimed keys. Free a slot by claiming or deleting an existing key.
                      </p>

                    </div>
                  )}

                  {/* EXPORT — txt + json download action rows */}
                  {tab === 'export' && (
                    <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden divide-y divide-separator">

                      <div className="px-4 py-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <DocumentText size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-[13px] text-foreground/85">Download as TXT</p>
                            <p className="text-[11px] text-foreground/40 truncate">Plain list of keys</p>
                          </div>
                        </div>
                        <Button
                          variant   ="secondary"
                          size      ="sm"
                          isDisabled={dl_loading !== null}
                          onPress   ={() => handle_download_keys('txt')}
                        >
                          {dl_loading === 'txt' ? 'Downloading...' : 'Download'}
                        </Button>
                      </div>

                      <div className="px-4 py-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <DownloadMinimalistic size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-[13px] text-foreground/85">Download as JSON</p>
                            <p className="text-[11px] text-foreground/40 truncate">Recommended for migrations</p>
                          </div>
                        </div>
                        <Button
                          variant   ="secondary"
                          size      ="sm"
                          isDisabled={dl_loading !== null}
                          onPress   ={() => handle_download_keys('json')}
                        >
                          {dl_loading === 'json' ? 'Downloading...' : 'Download'}
                        </Button>
                      </div>

                    </div>
                  )}

                  {/* IMPORT — two-state wizard: pre-upload file picker → post-parse mapping dropdowns. */}
                  {tab === 'import' && (() => {

                    // - hidden file input shared by both states. accept attribute restricts to .json only. - \\
                    const __file_input = (
                      <input
                        ref      ={import_ref}
                        type     ="file"
                        accept   =".json,application/json"
                        className="hidden"
                        onChange ={e => { void __handle_file_pick(e.target.files?.[0] ?? null) }}
                      />
                    )

                    // - state A: no parsed file yet (or parse failed). show the picker + any parse error. - \\
                    if (import_rows.length === 0) {
                      return (
                        <div className="space-y-3">

                          <p className="px-1 text-[11px] text-foreground/45 leading-relaxed">
                            Drop a <span className="font-mono text-foreground/60">.json</span> file — the system reads the column names and lets you pick which one feeds each destination field. Rows with a Discord ID are pre-whitelisted; the rest become unclaimed keys.
                          </p>

                          <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden">
                            {__file_input}
                            <div className="px-4 py-3 flex items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <DocumentText size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                                <div className="min-w-0">
                                  <p className="text-[13px] text-foreground/85 truncate">
                                    {import_file ? import_file.name : 'Choose file'}
                                  </p>
                                  <p className="text-[11px] text-foreground/40 truncate">
                                    {import_file
                                      ? `${(import_file.size / 1024).toFixed(1)} KB`
                                      : 'JSON only · max 5 MB · 5,000 rows'}
                                  </p>
                                </div>
                              </div>
                              <Button
                                variant="secondary"
                                size   ="sm"
                                onPress={() => import_ref.current?.click()}
                              >
                                Browse
                              </Button>
                            </div>
                          </div>

                          {parse_error && (
                            <p className="px-1 text-[11px] text-danger leading-relaxed">
                              {parse_error}
                            </p>
                          )}

                        </div>
                      )
                    }

                    // - state B: file parsed. render mapping dropdowns + preview + submit. each dropdown   - \\
                    // - shows every detected JSON field name plus a sentinel option (SKIP for optional      - \\
                    // - fields, PICK for the required discord_id).                                          - \\
                    const __option_for = (id: string) =>
                      <ListBox.Item key={id} id={id} textValue={id}>
                        {id === __SENTINEL_SKIP ? "(don't map)"
                         : id === __SENTINEL_PICK ? '(pick a field — required)'
                         : id}
                        <ListBox.ItemIndicator />
                      </ListBox.Item>

                    // - valid_count = rows whose mapped discord_id sanitizes to a real snowflake. drives    - \\
                    // - preview + submit-enable. skipped_count is the rest (preview only — they're dropped). - \\
                    const __DISCORD_RE = /^\d{17,20}$/
                    const __valid_count = map_discord_id === __SENTINEL_PICK
                      ? 0
                      : import_rows.filter(r => {
                          const v = r[map_discord_id]
                          const s = typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : ''
                          return __DISCORD_RE.test(s)
                        }).length
                    const __skipped_count = import_rows.length - __valid_count

                    return (
                      <div className="space-y-3">

                        {__file_input}

                        <p className="px-1 text-[11px] text-foreground/45 leading-relaxed">
                          Pick which JSON field feeds each destination column. We detected{' '}
                          <span className="text-foreground/60">{import_fields.length}</span> field{import_fields.length === 1 ? '' : 's'} across{' '}
                          <span className="text-foreground/60">{import_rows.length.toLocaleString()}</span> row{import_rows.length === 1 ? '' : 's'}.
                          Keys are generated server-side — only lua-aegis can mint the 32-char format.
                        </p>

                        <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden divide-y divide-separator">

                          {/* discord id — REQUIRED. no skip option; placeholder blocks submit until picked. */}
                          <div className="px-4 py-3 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <UserRounded size={15} color="currentColor" weight="Bold" className={cn('shrink-0', map_discord_id === __SENTINEL_PICK ? 'text-danger/70' : 'text-foreground/45')} />
                              <div className="min-w-0">
                                <p className="text-[13px] text-foreground/85">
                                  Discord ID <span className="text-danger/70">*</span>
                                </p>
                                <p className="text-[11px] text-foreground/40 truncate">Every row must have one</p>
                              </div>
                            </div>
                            <Select
                              aria-label       ="Map Discord ID"
                              selectedKey      ={map_discord_id}
                              onSelectionChange={k => k && set_map_discord_id(String(k))}
                              className        ="w-44 shrink-0"
                            >
                              <Select.Trigger className="bg-foreground/[0.06] hover:bg-foreground/[0.09] whitespace-nowrap">
                                <Select.Value />
                                <Select.Indicator />
                              </Select.Trigger>
                              <Select.Popover>
                                <ListBox>
                                  {map_discord_id === __SENTINEL_PICK && __option_for(__SENTINEL_PICK)}
                                  {import_fields.map(__option_for)}
                                </ListBox>
                              </Select.Popover>
                            </Select>
                          </div>

                          {/* note */}
                          <div className="px-4 py-3 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <PenNewSquare size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                              <div className="min-w-0">
                                <p className="text-[13px] text-foreground/85">Note</p>
                                <p className="text-[11px] text-foreground/40 truncate">Free-form label per row</p>
                              </div>
                            </div>
                            <Select
                              aria-label       ="Map note"
                              selectedKey      ={map_note}
                              onSelectionChange={k => k && set_map_note(String(k))}
                              className        ="w-44 shrink-0"
                            >
                              <Select.Trigger className="bg-foreground/[0.06] hover:bg-foreground/[0.09] whitespace-nowrap">
                                <Select.Value />
                                <Select.Indicator />
                              </Select.Trigger>
                              <Select.Popover>
                                <ListBox>
                                  {__option_for(__SENTINEL_SKIP)}
                                  {import_fields.map(__option_for)}
                                </ListBox>
                              </Select.Popover>
                            </Select>
                          </div>

                          {/* expire (days) */}
                          <div className="px-4 py-3 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <Calendar size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                              <div className="min-w-0">
                                <p className="text-[13px] text-foreground/85">Expire — duration (days)</p>
                                <p className="text-[11px] text-foreground/40 truncate">Days until key expires</p>
                              </div>
                            </div>
                            <Select
                              aria-label       ="Map expire (days)"
                              selectedKey      ={map_expire_days}
                              onSelectionChange={k => k && set_map_expire_days(String(k))}
                              className        ="w-44 shrink-0"
                            >
                              <Select.Trigger className="bg-foreground/[0.06] hover:bg-foreground/[0.09] whitespace-nowrap">
                                <Select.Value />
                                <Select.Indicator />
                              </Select.Trigger>
                              <Select.Popover>
                                <ListBox>
                                  {__option_for(__SENTINEL_SKIP)}
                                  {import_fields.map(__option_for)}
                                </ListBox>
                              </Select.Popover>
                            </Select>
                          </div>

                          {/* expire (absolute unix) */}
                          <div className="px-4 py-3 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <ClockCircle size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                              <div className="min-w-0">
                                <p className="text-[13px] text-foreground/85">Expire — absolute (unix)</p>
                                <p className="text-[11px] text-foreground/40 truncate">Wins over days when both set</p>
                              </div>
                            </div>
                            <Select
                              aria-label       ="Map expire (unix)"
                              selectedKey      ={map_expire_unix}
                              onSelectionChange={k => k && set_map_expire_unix(String(k))}
                              className        ="w-44 shrink-0"
                            >
                              <Select.Trigger className="bg-foreground/[0.06] hover:bg-foreground/[0.09] whitespace-nowrap">
                                <Select.Value />
                                <Select.Indicator />
                              </Select.Trigger>
                              <Select.Popover>
                                <ListBox>
                                  {__option_for(__SENTINEL_SKIP)}
                                  {import_fields.map(__option_for)}
                                </ListBox>
                              </Select.Popover>
                            </Select>
                          </div>

                        </div>

                        {/* preview banner — live derived from the current mapping */}
                        <div className="rounded-2xl bg-default/20 border border-separator px-4 py-3 text-[11px] text-foreground/55 leading-relaxed">
                          <span className="text-foreground/75 font-medium">{import_rows.length.toLocaleString()}</span> row{import_rows.length === 1 ? '' : 's'} ·{' '}
                          <span className="text-success">{__valid_count.toLocaleString()}</span> ready ·{' '}
                          <span className={cn(__skipped_count > 0 ? 'text-warning' : 'text-foreground/45')}>
                            {__skipped_count.toLocaleString()}
                          </span> skipped {__skipped_count > 0 && <span className="text-foreground/35">(no valid Discord ID)</span>}
                        </div>

                        {/* action row: re-upload (resets wizard) + import (submits) */}
                        <div className="flex items-center gap-2">
                          <Button
                            variant   ="secondary"
                            size      ="sm"
                            isDisabled={import_loading}
                            onPress   ={() => { void __handle_file_pick(null); import_ref.current?.click() }}
                          >
                            Re-upload
                          </Button>
                          <div className="flex-1" />
                          <Button
                            variant   ="primary"
                            size      ="sm"
                            isDisabled={import_loading || map_discord_id === __SENTINEL_PICK || __valid_count === 0}
                            onPress   ={handle_import}
                          >
                            {import_loading
                              ? 'Importing...'
                              : map_discord_id === __SENTINEL_PICK
                                ? 'Pick a Discord ID field'
                                : `Import ${__valid_count.toLocaleString()}`}
                          </Button>
                        </div>

                      </div>
                    )
                  })()}

                  {/* TOOLS — compensate days (labeled input + button) + reset HWID action row */}
                  {tab === 'tools' && (
                    <div className="space-y-4">

                      <div className="flex flex-col gap-1.5">
                        <label className="flex items-center gap-1.5 text-[11px] text-foreground/50">
                          <Calendar size={11} color="currentColor" weight="Bold" />
                          Compensate days
                        </label>
                        <div className="flex items-center gap-2">
                          <Input
                            aria-label ="Days to add as compensation"
                            type       ="number"
                            placeholder="Days to add to every user&apos;s key"
                            value      ={comp_days}
                            onChange   ={e => set_comp_days(e.target.value)}
                            className  ="flex-1 bg-foreground/[0.06]"
                          />
                          <Button
                            variant   ="primary"
                            size      ="sm"
                            isDisabled={!comp_days || comp_loading}
                            onPress   ={handle_compensate}
                          >
                            {comp_loading ? 'Adding...' : 'Add'}
                          </Button>
                        </div>
                      </div>

                      <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden">
                        <div className="px-4 py-3 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <RefreshCircle size={15} color="currentColor" weight="Bold" className="text-danger/70 shrink-0" />
                            <div className="min-w-0">
                              <p className="text-[13px] text-foreground/85">Reset all HWIDs</p>
                              <p className="text-[11px] text-foreground/40 truncate">Rebind every user on next exec</p>
                            </div>
                          </div>
                          <Button
                            variant   ="danger-soft"
                            size      ="sm"
                            isDisabled={reset_hwid_loading}
                            onPress   ={handle_reset_hwid}
                          >
                            {reset_hwid_loading ? 'Resetting...' : 'Reset'}
                          </Button>
                        </div>
                      </div>

                      <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden">
                        <div className="px-4 py-3 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <Snowflake size={15} color="currentColor" weight="Bold" className="text-primary/70 shrink-0" />
                            <div className="min-w-0">
                              <p className="text-[13px] text-foreground/85">Freeze all keys</p>
                              <p className="text-[11px] text-foreground/40 truncate">Pause time + block execution on every key</p>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Button
                              variant   ="secondary"
                              size      ="sm"
                              isDisabled={freeze_loading !== null}
                              onPress   ={() => handle_freeze_all(false)}
                            >
                              <Play size={13} color="currentColor" weight="Bold" />
                              {freeze_loading === 'unfreeze' ? 'Unfreezing...' : 'Unfreeze'}
                            </Button>
                            <Button
                              variant   ="primary"
                              size      ="sm"
                              isDisabled={freeze_loading !== null}
                              onPress   ={() => handle_freeze_all(true)}
                            >
                              <Snowflake size={13} color="currentColor" weight="Bold" />
                              {freeze_loading === 'freeze' ? 'Freezing...' : 'Freeze'}
                            </Button>
                          </div>
                        </div>
                      </div>

                    </div>
                  )}

                  </div>
                </AnimatedTabContent>

              </div>
            )}
          </HuiModal.Dialog>
        </HuiModal.Container>
      </HuiModal.Backdrop>
    </HuiModal>
  )

}
