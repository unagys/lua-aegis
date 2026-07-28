'use client'

// - Discounts tab: promo codes. free codes mint a key with no payment; percent/flat codes reduce the      - \\
// - amount the gateway charges (we build the charge, so it's enforced); bonus_days adds days to any key.   - \\

import { useCallback, useEffect, useState } from 'react'
import { AddCircle, TrashBinMinimalistic,
         TagPrice }                         from '@solar-icons/react'
import { Xmark }                            from '@gravity-ui/icons'
import { csrf_fetch }                       from '@/lib/utils'
import { Card }                             from '@hui-component/card'
import { Table }                            from '@hui-component/table'
import { Button }                           from '@hui-component/button'
import { Input }                            from '@hui-component/input'
import { Switch }                           from '@hui-component/switch'
import { Select, ListBox }                  from '@hui-component/select'
import { toast }                            from '@hui-component/toast'
import { Calendar as HuiCalendar,
         DatePicker,
         DateField }                        from '@heroui/react'
import { getLocalTimeZone,
         parseDate,
         today,
         type CalendarDate }                from '@internationalized/date'
import { Modal as HuiModal,
         useOverlayState }                  from '@hui-component/modal'
import { SectionHeader,
         TabHeaderSkeleton,
         TableSkeleton,
         type skeleton_column }             from '../_components'

type kind = 'free' | 'percent' | 'flat'

interface discount {
  id: string; code: string; kind: kind; amount: number; bonus_days: number
  max_redemptions: number | null; redeemed_count: number; expires_at: number | null; active: boolean
}

interface draft {
  code: string; kind: kind; amount: string; bonus_days: string
  max_redemptions: string; expires_date: string; active: boolean
}

const __empty: draft = { code: '', kind: 'free', amount: '', bonus_days: '', max_redemptions: '', expires_date: '', active: true }

const __title    = 'Discounts'
const __subtitle = 'Promo codes. Free codes mint a key with no payment (giveaways). Percent/flat codes reduce the amount the gateway charges. Bonus days add to any key.'

// - same glyph the sidebar uses for this tab. - \\
const __icon = <TagPrice size={18} color="currentColor" />

const __skeleton_columns: skeleton_column[] = [
  { id: 'code',    label: 'Code',    cell: 'h-3.5 w-24 rounded' },
  { id: 'type',    label: 'Type',    cell: 'h-3 w-16 rounded' },
  { id: 'value',   label: 'Value',   cell: 'h-3 w-12 rounded' },
  { id: 'bonus',   label: 'Bonus',   cell: 'h-3 w-10 rounded' },
  { id: 'used',    label: 'Used',    cell: 'h-3 w-10 rounded' },
  { id: 'expires', label: 'Expires', cell: 'h-3 w-20 rounded' },
  { id: 'status',  label: 'Status',  cell: 'h-4 w-14 rounded-full' },
  { id: 'action',  label: <span className="sr-only">Actions</span>, cell: 'h-7 w-20 rounded-lg ml-auto', className: 'w-24' },
]

function to_date(unix: number | null): string {
  if (unix == null) return ''
  const d = new Date(unix * 1000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// - the draft keeps the day as a plain YYYY-MM-DD string; the picker speaks CalendarDate. going through - \\
// - parseDate/toString keeps the round-trip on the calendar day itself, with no timezone shift.         - \\
/**
 * @description parse a YYYY-MM-DD draft value into a calendar date for the picker.
 * @param {string} value - the draft day, empty when the code never expires
 * @returns {CalendarDate | null}
 */
function to_calendar_date(value: string): CalendarDate | null {

  if (!value) return null
  try { return parseDate(value) } catch { return null }

}

function Fields({ draft, set }: {
  draft: draft; set: (d: draft) => void
}) {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-foreground/50">Code</p>
          <Input value={draft.code} onChange={e => set({ ...draft, code: e.target.value.toUpperCase() })} placeholder="LAUNCH10" className="bg-foreground/[0.04] w-full font-mono" />
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-foreground/50">Type</p>
          <Select
            aria-label       ="Discount type"
            selectedKey      ={draft.kind}
            onSelectionChange={key => { if (key) set({ ...draft, kind: key as kind }) }}
            className        ="w-full"
          >
            <Select.Trigger className="w-full justify-between bg-foreground/[0.04] hover:bg-foreground/[0.06]">
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover className="min-w-56">
              <ListBox>
                <ListBox.Item id="free"    textValue="Free key (no payment)">Free key (no payment) <ListBox.ItemIndicator /></ListBox.Item>
                <ListBox.Item id="percent" textValue="Percent off">Percent off <ListBox.ItemIndicator /></ListBox.Item>
                <ListBox.Item id="flat"    textValue="Flat off">Flat off <ListBox.ItemIndicator /></ListBox.Item>
              </ListBox>
            </Select.Popover>
          </Select>
        </div>
        {draft.kind !== 'free' && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-foreground/50">{draft.kind === 'percent' ? 'Percent (0-100)' : <>Amount <span className="font-normal text-foreground/30">cents for USD, whole for IDR</span></>}</p>
            <Input type="number" value={draft.amount} onChange={e => set({ ...draft, amount: e.target.value })} className="bg-foreground/[0.04] w-full" />
          </div>
        )}
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-foreground/50">Bonus days <span className="font-normal text-foreground/30">added to the key</span></p>
          <Input type="number" value={draft.bonus_days} onChange={e => set({ ...draft, bonus_days: e.target.value })} placeholder="0" className="bg-foreground/[0.04] w-full" />
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-foreground/50">Max uses <span className="font-normal text-foreground/30">blank = unlimited</span></p>
          <Input type="number" value={draft.max_redemptions} onChange={e => set({ ...draft, max_redemptions: e.target.value })} className="bg-foreground/[0.04] w-full" />
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-foreground/50">Expires <span className="font-normal text-foreground/30">blank = never</span></p>
          <DatePicker
            aria-label="Expiry date"
            value     ={to_calendar_date(draft.expires_date)}
            onChange  ={v => set({ ...draft, expires_date: v ? v.toString() : '' })}
            minValue  ={today(getLocalTimeZone())}
            className ="w-full"
          >
            <DateField.Group fullWidth>
              <DateField.Input>
                {segment => <DateField.Segment segment={segment} />}
              </DateField.Input>
              <DateField.Suffix>
                <DatePicker.Trigger>
                  <DatePicker.TriggerIndicator />
                </DatePicker.Trigger>
              </DateField.Suffix>
            </DateField.Group>
            <DatePicker.Popover className="flex flex-col gap-3" style={{ minWidth: '288px' }}>
              <HuiCalendar aria-label="Expiry date">
                <HuiCalendar.Header>
                  <HuiCalendar.YearPickerTrigger>
                    <HuiCalendar.YearPickerTriggerHeading />
                    <HuiCalendar.YearPickerTriggerIndicator />
                  </HuiCalendar.YearPickerTrigger>
                  <HuiCalendar.NavButton slot="previous" />
                  <HuiCalendar.NavButton slot="next" />
                </HuiCalendar.Header>
                <HuiCalendar.Grid>
                  <HuiCalendar.GridHeader>
                    {day => <HuiCalendar.HeaderCell>{day}</HuiCalendar.HeaderCell>}
                  </HuiCalendar.GridHeader>
                  <HuiCalendar.GridBody>
                    {d => <HuiCalendar.Cell date={d} />}
                  </HuiCalendar.GridBody>
                </HuiCalendar.Grid>
                <HuiCalendar.YearPickerGrid>
                  <HuiCalendar.YearPickerGridBody>
                    {({ year }) => <HuiCalendar.YearPickerCell year={year} />}
                  </HuiCalendar.YearPickerGridBody>
                </HuiCalendar.YearPickerGrid>
              </HuiCalendar>
            </DatePicker.Popover>
          </DatePicker>
        </div>
      </div>
      <label className="flex items-center gap-2 text-xs text-foreground/60 pt-1">
        <Switch isSelected={draft.active} onChange={v => set({ ...draft, active: v })}><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
        Active
      </label>
    </div>
  )
}

function FormModal({ state, draft, set, submit, busy, title, label }: {
  state: ReturnType<typeof useOverlayState>; draft: draft; set: (d: draft) => void
  submit: () => void; busy: boolean; title: string; label: string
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
              <p className="text-[12px] text-foreground/40 mt-0.5">Free codes mint a key with no payment. Percent/flat codes reduce the amount the gateway charges.</p>
            </div>
            <div className="px-5 pb-4 overflow-y-auto">
              <Fields draft={draft} set={set} />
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

export default function DiscountsTab() {

  const [loading, set_loading]     = useState(true)
  const [discounts, set_discounts] = useState<discount[]>([])
  const [edit_id, set_edit_id]     = useState<string | null>(null)
  const [draft, set_draft]         = useState<draft>(__empty)
  const [busy, set_busy]           = useState(false)
  const modal                      = useOverlayState()

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/v3/store/manage/discounts').then(r => r.json())
      if (r.success) set_discounts(r.data.discounts as discount[])
    } catch { /* - non-fatal - */ } finally { set_loading(false) }
  }, [])

  useEffect(() => { load() }, [load])

  const to_body = (d: draft) => ({
    code: d.code.trim(), kind: d.kind,
    amount: d.kind === 'free' ? 0 : Math.max(0, Number(d.amount) || 0),
    bonus_days: Math.max(0, Number(d.bonus_days) || 0),
    max_redemptions: d.max_redemptions.trim() === '' ? null : Math.max(1, Number(d.max_redemptions)),
    expires_at: d.expires_date ? Math.floor(new Date(`${d.expires_date}T23:59:59`).getTime() / 1000) : null,
    active: d.active,
  })

  const create = useCallback(async () => {
    if (!draft.code.trim()) { toast.danger('Enter a code'); return }
    set_busy(true)
    try {
      const res  = await csrf_fetch('/api/v3/store/manage/discounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(to_body(draft)) })
      const json = await res.json()
      if (!res.ok || !json.success) { toast.danger(json.error ?? 'Failed'); return }
      modal.close(); set_draft(__empty); load()
    } catch { toast.danger('Something went wrong') } finally { set_busy(false) }
  }, [draft, load, modal])

  const save = useCallback(async () => {
    if (!edit_id) return
    set_busy(true)
    try {
      const res  = await csrf_fetch(`/api/v3/store/manage/discounts/${edit_id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(to_body(draft)) })
      const json = await res.json()
      if (!res.ok || !json.success) { toast.danger(json.error ?? 'Failed'); return }
      modal.close(); set_edit_id(null); set_draft(__empty); load()
    } catch { toast.danger('Something went wrong') } finally { set_busy(false) }
  }, [edit_id, draft, load, modal])

  const remove = useCallback(async (id: string) => {
    try {
      const res  = await csrf_fetch(`/api/v3/store/manage/discounts/${id}`, { method: 'DELETE' })
      const json = await res.json()
      if (!res.ok || !json.success) { toast.danger(json.error ?? 'Failed'); return }
      load()
    } catch { toast.danger('Something went wrong') }
  }, [load])

  const begin_add = () => {
    set_edit_id(null); set_draft(__empty); modal.open()
  }

  const begin = (d: discount) => {
    set_edit_id(d.id)
    set_draft({ code: d.code, kind: d.kind, amount: String(d.amount), bonus_days: String(d.bonus_days), max_redemptions: d.max_redemptions == null ? '' : String(d.max_redemptions), expires_date: to_date(d.expires_at), active: d.active })
    modal.open()
  }

  if (loading) return (
    <div className="space-y-5">
      <TabHeaderSkeleton icon={__icon} title={__title} subtitle={__subtitle} action />
      <TableSkeleton label="Discount codes" columns={__skeleton_columns} />
    </div>
  )

  const __kind_label: Record<kind, string> = { free: 'Free key', percent: 'Percent', flat: 'Flat' }

  // - a code is account-wide and carries no currency of its own, so a flat amount is shown as the raw   - \\
  // - minor-unit value the server subtracts. dividing by 100 would misread zero-decimal stores (IDR).   - \\
  const value_for = (d: discount) => d.kind === 'free' ? '—' : d.kind === 'percent' ? `${d.amount}%` : String(d.amount)

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <SectionHeader icon={__icon} title={__title} subtitle={__subtitle} />
        <Button variant="secondary" size="sm" onPress={begin_add}><AddCircle size={14} color="currentColor" /> New code</Button>
      </div>

      <FormModal
        state  ={modal}
        draft  ={draft}
        set    ={set_draft}
        submit ={edit_id ? save : create}
        busy   ={busy}
        title  ={edit_id ? 'Edit code' : 'New code'}
        label  ={edit_id ? 'Save' : 'Create'}
      />

      {discounts.length === 0 ? (
        <Card><div className="px-4 py-8 text-center text-sm text-foreground/35">No codes yet.</div></Card>
      ) : (
        <Card>
          <Card.Content className="p-0">
            <Table>
              <Table.ScrollContainer>
                <Table.Content aria-label="Discount codes">
                  <Table.Header>
                    <Table.Column id="code"    isRowHeader className="whitespace-nowrap">Code</Table.Column>
                    <Table.Column id="type"                className="whitespace-nowrap">Type</Table.Column>
                    <Table.Column id="value"               className="whitespace-nowrap">Value</Table.Column>
                    <Table.Column id="bonus"               className="whitespace-nowrap">Bonus</Table.Column>
                    <Table.Column id="used"                className="whitespace-nowrap">Used</Table.Column>
                    <Table.Column id="expires"             className="whitespace-nowrap">Expires</Table.Column>
                    <Table.Column id="status"              className="whitespace-nowrap">Status</Table.Column>
                    <Table.Column id="action"              className="w-24">
                      <span className="sr-only">Actions</span>
                    </Table.Column>
                  </Table.Header>
                  <Table.Body>
                    {discounts.map(d => (
                      <Table.Row key={d.id} id={d.id}>
                        <Table.Cell>
                          <span className="text-[13.5px] font-mono font-medium text-foreground">{d.code}</span>
                        </Table.Cell>
                        <Table.Cell>
                          <span className="text-[12px] text-foreground/45 whitespace-nowrap">{__kind_label[d.kind]}</span>
                        </Table.Cell>
                        <Table.Cell>
                          <span className="text-[12px] text-foreground/60 whitespace-nowrap">{value_for(d)}</span>
                        </Table.Cell>
                        <Table.Cell>
                          <span className="text-[12px] text-foreground/45 whitespace-nowrap">{d.bonus_days > 0 ? `+${d.bonus_days}d` : '—'}</span>
                        </Table.Cell>
                        <Table.Cell>
                          <span className="text-[12px] text-foreground/45 whitespace-nowrap">
                            {d.redeemed_count}{d.max_redemptions != null ? ` / ${d.max_redemptions}` : ''}
                          </span>
                        </Table.Cell>
                        <Table.Cell>
                          <span className="text-[12px] text-foreground/45 whitespace-nowrap">{d.expires_at == null ? 'Never' : to_date(d.expires_at)}</span>
                        </Table.Cell>
                        <Table.Cell>
                          <span className={d.active
                            ? 'text-[10px] px-1.5 py-0.5 rounded-full font-medium leading-none bg-emerald-500/15 text-emerald-400'
                            : 'text-[10px] px-1.5 py-0.5 rounded-full font-medium leading-none bg-foreground/[0.06] text-foreground/40'}>
                            {d.active ? 'Active' : 'Off'}
                          </span>
                        </Table.Cell>
                        <Table.Cell className="pr-2">
                          <div className="flex gap-1.5 justify-end">
                            <Button variant="secondary" size="sm" onPress={() => begin(d)}>Edit</Button>
                            <Button isIconOnly variant="danger-soft" size="sm" aria-label="Delete code" onPress={() => remove(d.id)}><TrashBinMinimalistic size={14} color="currentColor" weight="Bold" /></Button>
                          </div>
                        </Table.Cell>
                      </Table.Row>
                    ))}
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
