'use client'

// - Products tab: the tiers the owner sells. each tier points at any of the account's projects and carries - \\
// - a real price the chosen gateway charges.                                                               - \\

import { useCallback, useEffect, useState } from 'react'
import { AddCircle, TrashBinMinimalistic,
         Box }                              from '@solar-icons/react'
import { Xmark }                            from '@gravity-ui/icons'
import { csrf_fetch }                       from '@/lib/utils'
import { Card }                             from '@hui-component/card'
import { Table }                            from '@hui-component/table'
import { Button }                           from '@hui-component/button'
import { Input }                            from '@hui-component/input'
import { Switch }                           from '@hui-component/switch'
import { Select, ListBox }                  from '@hui-component/select'
import { toast }                            from '@hui-component/toast'
import { Modal as HuiModal,
         useOverlayState }                  from '@hui-component/modal'
import { SectionHeader,
         TabHeaderSkeleton,
         TableSkeleton,
         type skeleton_column }             from '../_components'

interface project_opt { id: string; name: string; script_count: number }

interface product {
  id           : string
  project_id   : string
  label        : string
  duration_days: number | null
  amount_cents : number
  currency     : string
  active       : boolean
}

interface draft {
  project_id: string; label: string; duration_days: string
  amount: string; currency: string; active: boolean
}

const __empty: draft = { project_id: '', label: '', duration_days: '', amount: '', currency: 'USD', active: true }

const __title    = 'Products'
const __subtitle = 'The tiers buyers can purchase. Each points at one of your projects and sets the price your gateway charges.'

// - same glyph the sidebar uses for this tab. - \\
const __icon = <Box size={18} color="currentColor" />

const __skeleton_columns: skeleton_column[] = [
  { id: 'tier',     label: 'Tier',     cell: 'h-3.5 w-28 rounded' },
  { id: 'project',  label: 'Project',  cell: 'h-3 w-40 rounded' },
  { id: 'price',    label: 'Price',    cell: 'h-3 w-20 rounded' },
  { id: 'duration', label: 'Duration', cell: 'h-3 w-16 rounded' },
  { id: 'status',   label: 'Status',   cell: 'h-4 w-12 rounded-full' },
  { id: 'action',   label: <span className="sr-only">Actions</span>, cell: 'h-7 w-20 rounded-lg ml-auto', className: 'w-24' },
]

// - major ↔ minor units. zero-decimal currencies (IDR/JPY/…) store the whole amount. - \\
const __zero = new Set(['IDR', 'JPY', 'KRW', 'VND'])

// - union of what the connected gateways can actually charge (lib/gateways/*.ts `currencies`).      - \\
// - USD + IDR lead the list because they are the two the storefront sells in today.                 - \\
const __currencies: { code: string; name: string }[] = [
  { code: 'USD', name: 'US Dollar'        },
  { code: 'IDR', name: 'Indonesian Rupiah'},
  { code: 'AUD', name: 'Australian Dollar'},
  { code: 'BRL', name: 'Brazilian Real'   },
  { code: 'CAD', name: 'Canadian Dollar'  },
  { code: 'CHF', name: 'Swiss Franc'      },
  { code: 'CZK', name: 'Czech Koruna'     },
  { code: 'DKK', name: 'Danish Krone'     },
  { code: 'EUR', name: 'Euro'             },
  { code: 'GBP', name: 'British Pound'    },
  { code: 'HKD', name: 'Hong Kong Dollar' },
  { code: 'HUF', name: 'Hungarian Forint' },
  { code: 'ILS', name: 'Israeli Shekel'   },
  { code: 'JPY', name: 'Japanese Yen'     },
  { code: 'MXN', name: 'Mexican Peso'     },
  { code: 'MYR', name: 'Malaysian Ringgit'},
  { code: 'NOK', name: 'Norwegian Krone'  },
  { code: 'NZD', name: 'New Zealand Dollar' },
  { code: 'PHP', name: 'Philippine Peso'  },
  { code: 'PLN', name: 'Polish Zloty'     },
  { code: 'SEK', name: 'Swedish Krona'    },
  { code: 'SGD', name: 'Singapore Dollar' },
  { code: 'THB', name: 'Thai Baht'        },
  { code: 'TWD', name: 'Taiwan Dollar'    },
  { code: 'VND', name: 'Vietnamese Dong'  },
]

function to_cents(amount: string, ccy: string): number {
  const n = Number(amount) || 0
  return __zero.has(ccy.toUpperCase()) ? Math.round(n) : Math.round(n * 100)
}
function from_cents(cents: number, ccy: string): string {
  return __zero.has(ccy.toUpperCase()) ? String(cents) : (cents / 100).toFixed(2)
}

/**
 * @description currency options for the picker, keeping a tier's stored code selectable even when it
 *   predates the list (the API accepts any 3-8 char code).
 * @param {string} current - the code held by the draft
 * @returns {{ code: string; name: string }[]}
 */
function currency_options(current: string): { code: string; name: string }[] {

  const code = current.trim().toUpperCase()
  if (!code || __currencies.some(c => c.code === code)) return __currencies
  return [{ code, name: 'Stored on this tier' }, ...__currencies]

}

function Fields({ projects, draft, set }: {
  projects: project_opt[]; draft: draft; set: (d: draft) => void
}) {
  const picked     = projects.find(p => p.id === draft.project_id) ?? null
  const currencies = currency_options(draft.currency)
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-foreground/50">Tier name</p>
          <Input value={draft.label} onChange={e => set({ ...draft, label: e.target.value })} placeholder="30 Days" className="bg-foreground/[0.04] w-full" />
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-foreground/50">Project</p>
          <Select
            aria-label       ="Project"
            placeholder      ="Select a project…"
            selectedKey      ={draft.project_id || null}
            onSelectionChange={key => set({ ...draft, project_id: key ? String(key) : '' })}
            className        ="w-full"
          >
            <Select.Trigger className="w-full justify-between bg-foreground/[0.04] hover:bg-foreground/[0.06]">
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover className="min-w-64 max-h-64">
              <ListBox>
                {projects.map(p => (
                  <ListBox.Item key={p.id} id={p.id} textValue={p.name}>
                    {p.name} <span className="text-foreground/40">· {p.script_count} script{p.script_count === 1 ? '' : 's'}</span> <ListBox.ItemIndicator />
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
          {picked && picked.script_count === 0 && (
            <p className="text-[11px] text-amber-400/70">This project has no script yet — buyers cannot be delivered a key.</p>
          )}
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-foreground/50">Duration <span className="font-normal text-foreground/30">days (blank = permanent)</span></p>
          <Input type="number" value={draft.duration_days} onChange={e => set({ ...draft, duration_days: e.target.value })} placeholder="30" className="bg-foreground/[0.04] w-full" />
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-foreground/50">Price <span className="font-normal text-foreground/30">charged to the buyer</span></p>
          <div className="flex gap-2">
            <Input type="number" value={draft.amount} onChange={e => set({ ...draft, amount: e.target.value })} placeholder="5.00" className="bg-foreground/[0.04] flex-1 min-w-0" />
            <Select
              aria-label       ="Currency"
              selectedKey      ={draft.currency || null}
              onSelectionChange={key => set({ ...draft, currency: key ? String(key) : '' })}
              className        ="shrink-0"
            >
              <Select.Trigger className="w-[104px] justify-between bg-foreground/[0.04] hover:bg-foreground/[0.06]">
                {/* - trigger stays code-only; the full name would overflow this width. - */}
                <Select.Value>{({ selectedText }) => selectedText}</Select.Value>
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover className="min-w-56 max-h-64">
                <ListBox>
                  {currencies.map(c => (
                    <ListBox.Item key={c.code} id={c.code} textValue={c.code}>
                      {c.code} <span className="text-foreground/40">· {c.name}</span> <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
          </div>
        </div>
      </div>
      <label className="flex items-center gap-2 text-xs text-foreground/60 pt-1">
        <Switch isSelected={draft.active} onChange={v => set({ ...draft, active: v })}><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
        Active (shown on storefront)
      </label>
    </div>
  )
}

function FormModal({ state, projects, draft, set, submit, busy, title, label }: {
  state: ReturnType<typeof useOverlayState>; projects: project_opt[]; draft: draft
  set: (d: draft) => void; submit: () => void; busy: boolean; title: string; label: string
}) {
  return (
    <HuiModal state={state}>
      <HuiModal.Backdrop isDismissable={!busy}>
        <HuiModal.Container placement="center">
          <HuiModal.Dialog className="!p-0 overflow-hidden liquid-glass-border sm:!max-w-[520px] max-h-[calc(100dvh-2rem)] flex flex-col">
            <Button isIconOnly variant="ghost" size="sm" aria-label="Close" onPress={state.close} isDisabled={busy} className="absolute top-3 right-3 z-20 bg-default/40 backdrop-blur-md hover:bg-default/65 liquid-glass-border">
              <Xmark />
            </Button>
            <div className="px-5 pt-5 pb-3">
              <p className="text-[17px] font-normal text-foreground/95 leading-tight pr-10" style={{ letterSpacing: '-0.2px' }}>{title}</p>
              <p className="text-[12px] text-foreground/40 mt-0.5">Points at one of your projects. The buyer pays this price through your connected gateway.</p>
            </div>
            <div className="px-5 pb-4 overflow-y-auto">
              <Fields projects={projects} draft={draft} set={set} />
            </div>
            <div className="flex justify-end gap-2 px-5 py-3.5 border-t border-separator">
              <Button variant="secondary" size="sm" onPress={state.close} isDisabled={busy}>Cancel</Button>
              <Button variant="primary"   size="sm" onPress={submit}      isDisabled={busy}>{busy ? 'Saving…' : label}</Button>
            </div>
          </HuiModal.Dialog>
        </HuiModal.Container>
      </HuiModal.Backdrop>
    </HuiModal>
  )
}

export default function ProductsTab() {

  const [loading, set_loading]   = useState(true)
  const [projects, set_projects] = useState<project_opt[]>([])
  const [products, set_products] = useState<product[]>([])
  const [edit_id, set_edit_id]   = useState<string | null>(null)
  const [draft, set_draft]       = useState<draft>(__empty)
  const [busy, set_busy]         = useState(false)
  const modal                    = useOverlayState()

  const load = useCallback(async () => {
    try {
      const [m, p] = await Promise.all([
        fetch('/api/v3/store/manage').then(r => r.json()),
        fetch('/api/v3/store/manage/products').then(r => r.json()),
      ])
      if (m.success) set_projects(m.data.projects as project_opt[])
      if (p.success) set_products(p.data.products as product[])
    } catch { /* - non-fatal - */ }
    finally { set_loading(false) }
  }, [])

  useEffect(() => { load() }, [load])

  const to_body = (d: draft) => ({
    project_id   : d.project_id,
    label        : d.label.trim(),
    duration_days: d.duration_days.trim() === '' ? null : Number(d.duration_days),
    amount_cents : to_cents(d.amount, d.currency),
    currency     : d.currency.trim() || 'USD',
    active       : d.active,
  })

  const create = useCallback(async () => {
    if (!draft.label.trim() || !draft.project_id) { toast.danger('Tier name and project are required'); return }
    set_busy(true)
    try {
      const res  = await csrf_fetch('/api/v3/store/manage/products', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(to_body(draft)) })
      const json = await res.json()
      if (!res.ok || !json.success) { toast.danger(json.error ?? 'Failed'); return }
      modal.close(); set_draft(__empty); load()
    } catch { toast.danger('Something went wrong') } finally { set_busy(false) }
  }, [draft, load, modal])

  const save = useCallback(async () => {
    if (!edit_id) return
    set_busy(true)
    try {
      const res  = await csrf_fetch(`/api/v3/store/manage/products/${edit_id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(to_body(draft)) })
      const json = await res.json()
      if (!res.ok || !json.success) { toast.danger(json.error ?? 'Failed'); return }
      modal.close(); set_edit_id(null); set_draft(__empty); load()
    } catch { toast.danger('Something went wrong') } finally { set_busy(false) }
  }, [edit_id, draft, load, modal])

  const remove = useCallback(async (id: string) => {
    try {
      const res  = await csrf_fetch(`/api/v3/store/manage/products/${id}`, { method: 'DELETE' })
      const json = await res.json()
      if (!res.ok || !json.success) { toast.danger(json.error ?? 'Failed'); return }
      load()
    } catch { toast.danger('Something went wrong') }
  }, [load])

  const begin_add = () => { set_edit_id(null); set_draft(__empty); modal.open() }

  const begin = (p: product) => {
    set_edit_id(p.id)
    set_draft({ project_id: p.project_id, label: p.label, duration_days: p.duration_days == null ? '' : String(p.duration_days), amount: from_cents(p.amount_cents, p.currency), currency: p.currency, active: p.active })
    modal.open()
  }

  if (loading) return (
    <div className="space-y-5">
      <TabHeaderSkeleton icon={__icon} title={__title} subtitle={__subtitle} action />
      <TableSkeleton label="Products" columns={__skeleton_columns} />
    </div>
  )

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <SectionHeader icon={__icon} title={__title} subtitle={__subtitle} />
        <Button variant="secondary" size="sm" onPress={begin_add}><AddCircle size={14} color="currentColor" /> Add tier</Button>
      </div>

      <FormModal
        state   ={modal}
        projects={projects}
        draft   ={draft}
        set     ={set_draft}
        submit  ={edit_id ? save : create}
        busy    ={busy}
        title   ={edit_id ? 'Edit tier' : 'Add tier'}
        label   ={edit_id ? 'Save' : 'Add tier'}
      />

      {products.length === 0 ? (
        <Card><div className="px-4 py-8 text-center text-sm text-foreground/35">No tiers yet.</div></Card>
      ) : (
        <Card>
          <Card.Content className="p-0">
            <Table>
              <Table.ScrollContainer>
                <Table.Content aria-label="Products">
                  <Table.Header>
                    <Table.Column id="tier"     isRowHeader className="whitespace-nowrap">Tier</Table.Column>
                    <Table.Column id="project"              className="whitespace-nowrap">Project</Table.Column>
                    <Table.Column id="price"                className="whitespace-nowrap">Price</Table.Column>
                    <Table.Column id="duration"             className="whitespace-nowrap">Duration</Table.Column>
                    <Table.Column id="status"               className="whitespace-nowrap">Status</Table.Column>
                    <Table.Column id="action"               className="w-24">
                      <span className="sr-only">Actions</span>
                    </Table.Column>
                  </Table.Header>
                  <Table.Body>
                    {products.map(p => {
                      const project = projects.find(x => x.id === p.project_id)
                      return (
                        <Table.Row key={p.id} id={p.id}>
                          <Table.Cell>
                            <span className="text-[13.5px] font-medium text-foreground">{p.label}</span>
                          </Table.Cell>
                          <Table.Cell>
                            {project
                              ? <span className="text-[12px] text-foreground/45 whitespace-nowrap">{project.name} <span className="text-foreground/25">· {project.script_count} script{project.script_count === 1 ? '' : 's'}</span></span>
                              : <span className="text-[12px] text-amber-400/70 whitespace-nowrap">Project missing</span>}
                          </Table.Cell>
                          <Table.Cell>
                            <span className="text-[12px] text-foreground/60 whitespace-nowrap">{from_cents(p.amount_cents, p.currency)} {p.currency}</span>
                          </Table.Cell>
                          <Table.Cell>
                            <span className="text-[12px] text-foreground/45 whitespace-nowrap">{p.duration_days == null ? 'Permanent' : `${p.duration_days} days`}</span>
                          </Table.Cell>
                          <Table.Cell>
                            <span className={p.active
                              ? 'text-[10px] px-1.5 py-0.5 rounded-full font-medium leading-none bg-emerald-500/15 text-emerald-400'
                              : 'text-[10px] px-1.5 py-0.5 rounded-full font-medium leading-none bg-foreground/[0.06] text-foreground/40'}>
                              {p.active ? 'Live' : 'Hidden'}
                            </span>
                          </Table.Cell>
                          <Table.Cell className="pr-2">
                            <div className="flex gap-1.5 justify-end">
                              <Button variant="secondary" size="sm" onPress={() => begin(p)}>Edit</Button>
                              <Button isIconOnly variant="danger-soft" size="sm" aria-label="Delete tier" onPress={() => remove(p.id)}><TrashBinMinimalistic size={14} color="currentColor" weight="Bold" /></Button>
                            </div>
                          </Table.Cell>
                        </Table.Row>
                      )
                    })}
                  </Table.Body>
                </Table.Content>
              </Table.ScrollContainer>
            </Table>
          </Card.Content>
        </Card>
      )}
    </div>
  )

}
