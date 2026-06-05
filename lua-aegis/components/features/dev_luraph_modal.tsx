'use client'

// - dynamic Luraph obfuscation-settings modal for development mode. fetches the live option surface  - \\
// - from /api/v3/sync/loader/luraph-nodes (proxy of the Luraph node) and renders it: DROPDOWN→Select, - \\
// - CHECKBOX→Switch, PREMIUM_ONLY→badge, dependency-driven enable/disable. saved options feed the dev - \\
// - build as LURAPH_OPTIONS — production obfuscation is untouched.                                     - \\

import { useEffect, useState }       from 'react'
import { AppModal }                  from '@hui-component/modal'
import type { UseOverlayStateReturn } from '@hui-component/modal'
import { Select, ListBox }           from '@hui-component/select'
import { Switch }                    from '@hui-component/switch'
import { Chip }                      from '@hui-component/chip'
import { Button }                    from '@hui-component/button'
import { Spinner }                   from '@hui-component/spinner'
import { cn }                        from '@/lib/utils'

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
 * @description Luraph settings modal. lazily loads the live option surface on first open, lets the
 *   operator tune it, and emits the chosen options via onSave (persisted to the dev config).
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
        // - seed the draft: saved value wins over node defaults. - \\
        set_draft({ ...json.data.defaults, ...value })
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
    for (const [dep_key, allowed] of Object.entries(opt.dependencies)) {
      const cur = draft[dep_key]
      if (typeof cur !== 'string' || !allowed.includes(cur)) return false
    }
    return true

  }

  return (
    <AppModal
      state      ={state}
      title      ="Luraph obfuscation settings"
      description="Applied to the next dev loader build only — production obfuscation is untouched."
      size       ="lg"
      scroll     ="inside"
      footer     ={
        <div className="flex gap-2">
          <Button slot="close" variant="secondary">Cancel</Button>
          <Button variant="primary" isDisabled={busy || !nodes} onPress={() => { onSave(draft); state.close() }}>
            {busy ? 'Saving…' : 'Save settings'}
          </Button>
        </div>
      }
    >
      {loading && <div className="grid place-items-center py-10"><Spinner /></div>}
      {err && <p className="text-[13px] text-rose-400">{err}</p>}

      {nodes && (
        <div className="space-y-3 text-[13px]">
          {Object.entries(nodes.options).map(([key, opt]) => {

            const enabled    = dep_met(opt)
            const is_premium = opt.tier === 'PREMIUM_ONLY'

            return (
              <div key={key} className={cn('rounded-2xl border border-white/[0.07] bg-white/[0.025] px-4 py-3', !enabled && 'opacity-40')}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-foreground/85">{opt.name}</span>
                      {is_premium    && <Chip size="sm" variant="soft" color="warning">Premium</Chip>}
                      {opt.required  && <Chip size="sm" variant="soft" color="default">Required</Chip>}
                    </div>
                    <p className="mt-0.5 text-[12px] leading-relaxed text-foreground/45">{opt.description}</p>
                  </div>
                  <div className="shrink-0">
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
                        className        ="min-w-[150px]"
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
              </div>
            )

          })}
        </div>
      )}
    </AppModal>
  )

}
