'use client'

// - Luraph obfuscation-settings modal for development mode, drawn as a git-graph: a single vertical    - \\
// - rail with one NODE per option (filled accent = on / non-default, muted = default, faded = its       - \\
// - dependency isn't met). fetches the live option surface from /api/v3/sync/loader/luraph-nodes; the   - \\
// - saved options feed the next dev build as LURAPH_OPTIONS.                                             - \\

import { useEffect, useState }        from 'react'
import { AppModal }                   from '@hui-component/modal'
import type { UseOverlayStateReturn } from '@hui-component/modal'
import { Select, ListBox }            from '@hui-component/select'
import { Switch }                     from '@hui-component/switch'
import { Button }                     from '@hui-component/button'
import { Command }                    from '@solar-icons/react'
import { cn }                         from '@/lib/utils'

type option_value = string | boolean

interface luraph_node_option {
  name         : string
  description  : string
  tier         : string
  type         : string
  choices      : string[]
  required     : boolean
  dependencies?: Record<string, string[]>
}

interface nodes_payload {
  recommended_id: string
  options       : Record<string, luraph_node_option>
  defaults      : Record<string, option_value>
}

interface dev_luraph_modal_props {
  state : UseOverlayStateReturn
  value : Record<string, option_value>
  busy  : boolean
  onSave: (opts: Record<string, option_value>) => void
}

/**
 * @description Luraph settings modal. lazily loads the live option surface on first open, renders it as
 *   a git-style node rail, and emits the chosen options via onSave (persisted to the dev config).
 * @param {dev_luraph_modal_props} props
 * @returns {JSX.Element}
 */
export function DevLuraphModal({ state, value, busy, onSave }: dev_luraph_modal_props) {

  const [nodes,   set_nodes]   = useState<nodes_payload | null>(null)
  const [loading, set_loading] = useState(false)
  const [err,     set_err]     = useState<string | null>(null)
  const [draft,   set_draft]   = useState<Record<string, option_value>>({})

  // - fetch the live option surface lazily, the first time the modal opens. - \\
  useEffect(() => {

    if (!state.isOpen || nodes || loading) return
    set_loading(true)
    set_err(null)
    void (async () => {
      try {
        const res  = await fetch('/api/v3/sync/loader/luraph-nodes', { credentials: 'include', cache: 'no-store' })
        const json = await res.json() as { success?: boolean; data?: nodes_payload; error?: string }
        if (!res.ok || !json.success || !json.data) { set_err(json.error ?? 'Failed to load Luraph options'); return }
        set_nodes(json.data)
        set_draft({ ...json.data.defaults, ...value })   // - saved value wins over node defaults - \\
      } catch {
        set_err('Network error')
      } finally {
        set_loading(false)
      }
    })()

  }, [state.isOpen, nodes, loading, value])

  const set_opt = (key: string, v: option_value) => set_draft(prev => ({ ...prev, [key]: v }))

  // - an option is settable only when every dependency is met (parent dropdown value ∈ allowed list). - \\
  const dep_met = (opt: luraph_node_option): boolean => {

    if (!opt.dependencies) return true
    for (const [dk, allowed] of Object.entries(opt.dependencies)) {
      const cur = draft[dk]
      if (typeof cur !== 'string' || !allowed.includes(cur)) return false
    }
    return true

  }

  // - node "active" (filled dot) = an enabled checkbox OR a non-empty dropdown selection. - \\
  const is_active = (key: string, opt: luraph_node_option): boolean => {

    const v = draft[key]
    if (opt.type === 'CHECKBOX') return v === true
    return typeof v === 'string' && v.length > 0

  }

  const entries = nodes ? Object.entries(nodes.options) : []

  return (
    <AppModal
      state           ={state}
      title           ="Luraph obfuscation"
      description     ="Applied to the next dev build."
      icon            ={<Command size={18} weight="Bold" color="currentColor" />}
      icon_class_name ="bg-white/[0.06] text-foreground/80"
      size            ="lg"
      scroll          ="inside"
      footer          ={
        <div className="flex gap-2">
          <Button slot="close" variant="secondary">Cancel</Button>
          <Button variant="primary" isDisabled={busy || !nodes} onPress={() => { onSave(draft); state.close() }}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      }
    >
      {loading && (
        <div className="space-y-4">
          {[0, 1, 2, 3, 4].map(i => (
            <div key={i} className="flex items-center gap-3.5">
              <span className="h-[11px] w-[11px] shrink-0 rounded-full bg-white/[0.06]" />
              <div className="h-3 flex-1 rounded bg-white/[0.05]" />
              <div className="h-5 w-16 shrink-0 rounded bg-white/[0.05]" />
            </div>
          ))}
        </div>
      )}

      {err && <p className="text-[13px] text-rose-400">{err}</p>}

      {nodes && (
        <div className="relative">
          {/* git rail — one continuous vertical line behind the nodes */}
          <div aria-hidden className="pointer-events-none absolute left-[7px] top-5 bottom-5 w-px bg-white/[0.1]" />

          {entries.map(([key, opt]) => {

            const enabled    = dep_met(opt)
            const active     = is_active(key, opt)
            const is_premium = opt.tier === 'PREMIUM_ONLY'

            return (
              <div key={key} className={cn('relative flex items-start gap-3.5 py-3.5 pl-[26px]', !enabled && 'opacity-40')}>
                {/* node */}
                <span
                  aria-hidden
                  className={cn(
                    'absolute left-[2px] top-[1.05rem] h-[11px] w-[11px] rounded-full transition-colors',
                    active ? 'bg-accent' : 'bg-white/20',
                  )}
                />
                {/* label + description */}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13.5px] text-foreground/90">{opt.name}</span>
                    {is_premium && (
                      <span className="rounded-full border border-amber-400/30 px-1.5 py-px text-[10px] leading-none text-amber-300/80">Premium</span>
                    )}
                  </div>
                  <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-foreground/40">{opt.description}</p>
                </div>
                {/* control */}
                <div className="shrink-0 pt-0.5">
                  {opt.type === 'CHECKBOX' ? (
                    <Switch isSelected={draft[key] === true} isDisabled={!enabled} onChange={sel => set_opt(key, sel)}>
                      <Switch.Control><Switch.Thumb /></Switch.Control>
                    </Switch>
                  ) : opt.type === 'DROPDOWN' ? (
                    <Select
                      selectedKey      ={typeof draft[key] === 'string' ? draft[key] as string : null}
                      onSelectionChange={k => set_opt(key, String(k))}
                      isDisabled       ={!enabled}
                      aria-label       ={opt.name}
                      placeholder      ="Default"
                      className        ="min-w-[140px]"
                    >
                      <Select.Trigger>
                        <Select.Value />
                        <Select.Indicator />
                      </Select.Trigger>
                      <Select.Popover>
                        <ListBox>
                          {opt.choices.map(c => (
                            <ListBox.Item key={c} id={c} textValue={c}>{c} <ListBox.ItemIndicator /></ListBox.Item>
                          ))}
                        </ListBox>
                      </Select.Popover>
                    </Select>
                  ) : null}
                </div>
              </div>
            )

          })}
        </div>
      )}
    </AppModal>
  )

}
