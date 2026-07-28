'use client'

// - Payment methods section — connect the owner's own gateway credentials. money goes straight to      - \\
// - their account; we only mint the key once the webhook verifies.                                      - \\

import { useCallback, useEffect, useState } from 'react'
import { Xmark }                            from '@gravity-ui/icons'
import { csrf_fetch }                       from '@/lib/utils'
import { Card }                             from '@hui-component/card'
import { Button }                           from '@hui-component/button'
import { Chip }                             from '@hui-component/chip'
import { Input }                            from '@hui-component/input'
import { Switch }                           from '@hui-component/switch'
import { toast }                            from '@hui-component/toast'
import { Modal as HuiModal,
         useOverlayState }                  from '@hui-component/modal'
import { GatewayLogo }                      from '../../_gateway_logo'
import { useStorefront }                    from '../_context'
import type { gateway }                     from '../_context'

// !!! GATEWAY CONNECT MODAL !!! \\

function GatewayModal({ state, gw, busy, onSave }: {
  state: ReturnType<typeof useOverlayState>
  gw   : gateway | null
  busy : boolean
  onSave: (creds: Record<string, string>, mode: 'sandbox' | 'live') => void
}) {

  const [creds, set_creds] = useState<Record<string, string>>({})
  const [mode,  set_mode]  = useState<'sandbox' | 'live'>('sandbox')

  // - reset the form whenever a different gateway opens. - \\
  useEffect(() => { if (gw) { set_creds({}); set_mode(gw.mode) } }, [gw])

  if (!gw) return null

  // - some gateways (Tebex) have no webhook-register API: the owner pastes our URL into their panel, then - \\
  // - copies the signing secret back here. detected by the presence of a webhook_secret credential field.  - \\
  const manual_webhook = gw.fields.some(f => f.key === 'webhook_secret')

  return (
    <HuiModal state={state}>
      <HuiModal.Backdrop isDismissable={!busy}>
        <HuiModal.Container placement="center">
          <HuiModal.Dialog className="!p-0 overflow-hidden liquid-glass-border sm:!max-w-[480px] max-h-[calc(100dvh-2rem)] flex flex-col">
            <Button isIconOnly variant="ghost" size="sm" aria-label="Close" onPress={state.close} isDisabled={busy} className="absolute top-3 right-3 z-20 bg-default/40 backdrop-blur-md hover:bg-default/65 liquid-glass-border">
              <Xmark />
            </Button>
            <div className="px-5 pt-5 pb-3">
              <p className="text-[17px] font-normal text-foreground/95 leading-tight pr-10" style={{ letterSpacing: '-0.2px' }}>Connect {gw.label}</p>
              <p className="text-[12px] text-foreground/40 mt-0.5">Your keys stay encrypted. Payments go straight to your {gw.label} account. {manual_webhook ? 'Add the webhook endpoint below to your Tebex panel, then paste the signing secret here.' : 'Webhooks are set up for you automatically.'}</p>
            </div>

            <div className="px-5 pb-4 overflow-y-auto space-y-3">
              {manual_webhook && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-foreground/50">Webhook endpoint<span className="font-normal text-foreground/30 ml-1.5">add this in Tebex -&gt; Webhooks</span></p>
                  <div className="flex items-center gap-2">
                    <Input value={gw.webhook_url} readOnly className="bg-foreground/[0.04] w-full font-mono text-xs" />
                    <Button variant="secondary" size="sm" onPress={() => { navigator.clipboard?.writeText(gw.webhook_url); toast.success('Webhook URL copied') }}>Copy</Button>
                  </div>
                </div>
              )}

              {gw.fields.map(f => (
                <div key={f.key} className="space-y-1.5">
                  <p className="text-xs font-medium text-foreground/50">{f.label}{f.hint && <span className="font-normal text-foreground/30 ml-1.5">{f.hint}</span>}</p>
                  <Input
                    type       ={f.secret ? 'password' : 'text'}
                    value      ={creds[f.key] ?? ''}
                    onChange   ={e => set_creds(c => ({ ...c, [f.key]: e.target.value }))}
                    placeholder={gw.connected ? '•••••••• (leave blank to keep)' : ''}
                    className  ="bg-foreground/[0.04] w-full font-mono text-xs"
                  />
                </div>
              ))}

              <label className="flex items-center justify-between gap-3 pt-1">
                <span className="text-xs text-foreground/60">Live mode <span className="text-foreground/30">(off = sandbox / test)</span></span>
                <Switch isSelected={mode === 'live'} onChange={v => set_mode(v ? 'live' : 'sandbox')}><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
              </label>
            </div>

            <div className="flex justify-end gap-2 px-5 py-3.5 border-t border-separator">
              <Button variant="secondary" size="sm" onPress={state.close} isDisabled={busy}>Cancel</Button>
              <Button variant="primary"   size="sm" onPress={() => onSave(creds, mode)} isDisabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
            </div>
          </HuiModal.Dialog>
        </HuiModal.Container>
      </HuiModal.Backdrop>
    </HuiModal>
  )
}

// !!! SECTION !!! \\

/**
 * @description gateway list + connect/edit modal for the storefront's payment methods.
 * @returns {JSX.Element}
 */
export default function PaymentsSection() {

  const { data, busy, set_busy, reload } = useStorefront()

  const [active, set_active] = useState<gateway | null>(null)
  const modal                = useOverlayState()

  const toggle_gateway = useCallback(async (gw: gateway, enabled: boolean) => {
    try {
      const res  = await csrf_fetch(`/api/v3/store/manage/gateways/${gw.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) })
      const json = await res.json()
      if (!res.ok || !json.success) { toast.danger(json.error ?? 'Failed'); return }
      reload()
    } catch { toast.danger('Something went wrong') }
  }, [reload])

  const open_gateway = (gw: gateway) => { set_active(gw); modal.open() }

  const save_gateway = useCallback(async (creds: Record<string, string>, mode: 'sandbox' | 'live') => {
    if (!active) return
    const filled = Object.fromEntries(Object.entries(creds).filter(([, v]) => v.trim() !== ''))
    // - a fresh connect needs every secret field; editing may send only mode + changed fields. - \\
    const missing = active.fields.filter(f => f.secret && !active.connected && !filled[f.key])
    if (missing.length) { toast.danger(`Enter: ${missing.map(f => f.label).join(', ')}`); return }
    set_busy(true)
    try {
      const body: Record<string, unknown> = { mode }
      if (Object.keys(filled).length) body.credentials = filled
      const res  = await csrf_fetch(`/api/v3/store/manage/gateways/${active.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const json = await res.json()
      if (!res.ok || !json.success) { toast.danger(json.error ?? 'Failed'); return }
      toast.success(`${active.label} connected`)
      modal.close(); reload()
    } catch { toast.danger('Something went wrong') }
    finally { set_busy(false) }
  }, [active, modal, reload, set_busy])

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium text-foreground/70">Payment methods</h3>
      <Card>
        <ul className="p-2 space-y-0.5">
          {data.gateways.map(gw => (
            <li key={gw.id} className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl hover:bg-foreground/[0.03] transition-colors">
              <div className="min-w-0 flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl border border-foreground/[0.06] bg-foreground/[0.05] flex items-center justify-center text-foreground/85">
                  <GatewayLogo id={gw.id} size={18} />
                </div>
                <div className="min-w-0">
                  <p className="text-sm text-foreground/85 font-medium">{gw.label}</p>
                  {gw.creds_state === 'ok'
                    ? <span className="inline-flex flex-wrap items-center gap-1 mt-0.5">
                        {/* - two separate chips: connection state and charging mode answer different - */}
                        {/* - questions, so they read as their own facts instead of one run-on label.  - */}
                        <Chip color="success" variant="soft" size="sm">Connected</Chip>
                        {/* - the mode chip follows the CREDENTIALS: an sk_test_ key is sandbox no matter - */}
                        {/* - which switch position the owner saved. - */}
                        <Chip color={gw.effective_mode === 'live' ? 'accent' : 'default'} variant="soft" size="sm">
                          {gw.effective_mode === 'live' ? 'Live' : 'Sandbox'}
                        </Chip>
                        {gw.mode_mismatch && (
                          <Chip color="warning" variant="soft" size="sm">Saved as {gw.mode === 'live' ? 'Live' : 'Sandbox'} — the key says otherwise</Chip>
                        )}
                      </span>
                    : gw.creds_state === 'unreadable'
                      ? <Chip color="warning" variant="soft" size="sm" className="whitespace-nowrap mt-0.5">Needs reconnect</Chip>
                      : <span className="text-[11.5px] text-foreground/35 block mt-0.5">Not connected</span>}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {gw.connected && (
                  <Switch isSelected={gw.enabled} onChange={v => toggle_gateway(gw, v)} aria-label={`Enable ${gw.label}`}>
                    <Switch.Control><Switch.Thumb /></Switch.Control>
                  </Switch>
                )}
                <Button variant="secondary" size="sm" onPress={() => open_gateway(gw)}>{gw.connected ? 'Edit' : 'Connect'}</Button>
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <GatewayModal state={modal} gw={active} busy={busy} onSave={save_gateway} />
    </div>
  )

}
