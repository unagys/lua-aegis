'use client'

// - billing settings tab — current plan + extend membership + invite history - \\
import { useState, useEffect, Suspense } from 'react'
import { useSearchParams }              from 'next/navigation'
import { cn, csrf_fetch }               from '@/lib/utils'
import { useSettingsContext }            from '../_context'
import { fmt_date, get_plan_chip_color } from '../_shared'
import { plan_label }                    from '@/lib/plan_limits'
import { public_asset_url }              from '@/lib/public_asset_url'

import { Button, LoadingButton }         from '@hui-component/button'
import { Card }                          from '@hui-component/card'
import { Separator }                     from '@hui-component/separator'
import { Skeleton }                      from '@hui-component/skeleton'
import { Input, TextField }              from '@hui-component/input'
import { AlertDialog, useOverlayState }  from '@hui-component/alert-dialog'
import { Label, Description, FieldError } from '@heroui/react'

import { WalletMoney, ClockCircle,
         Calendar, DangerCircle }        from '@solar-icons/react'

import type { account_detail, account_plan } from '@/models'

// - asset filenames in /public/assets/plan/ don't have the underscore (`proplus.png`, not `pro_plus.png`); - \\
// - `free` has no asset. central mapping keeps the row + future surfaces consistent.                       - \\
const __plan_asset: Partial<Record<account_plan, string>> = {
  starter : public_asset_url('/assets/plan/starter.png'),
  pro     : public_asset_url('/assets/plan/pro.png'),
  pro_plus: public_asset_url('/assets/plan/proplus.png'),
  max     : public_asset_url('/assets/plan/max.png'),
}

// - extend membership window: 3 days before expiry. mirrors __EXTEND_WINDOW_DAYS in the redeem    - \\
// - controller so the UI hint and the server gate stay in sync.                                    - \\
const __EXTEND_WINDOW_DAYS = 3
const __SECONDS_PER_DAY    = 86_400

// - server response shape for /api/v3/accounts/:id/redeem. preview surfaces when the redeem would  - \\
// - lower the user's tier; client re-POSTs with confirm_downgrade=true to commit.                   - \\
interface __redeem_preview {
  requires_confirmation: 'downgrade'
  current_plan         : account_detail['plan']
  new_plan             : account_detail['plan']
  current_expiry_unix  : number
  base_duration_days   : number
  extra_days_carried   : number
  projected_expiry_unix: number
}

interface __redeem_success {
  plan              : account_detail['plan']
  invited_by        : string
  expiry_date_unix  : number
  downgraded        : boolean
  extra_days_carried: number
}

// - BILLING PAGE - \\

/**
 * @description billing settings page — current plan card + extend membership + invite history.
 *   uses `useSearchParams` for the ?invite= handoff so the export is wrapped in Suspense (Next 15
 *   requires a Suspense boundary around any client component that reads search params).
 * @returns {JSX.Element}
 */
export default function BillingPage() {
  return (
    <Suspense fallback={null}>
      <BillingPageInner />
    </Suspense>
  )
}

function BillingPageInner() {

  const { user, account, account_loading, on_account_update } = useSettingsContext()

  const plan    = account ? plan_label(account.plan) : '—'
  const is_paid = !!account && account.plan !== 'free'

  // - ?invite=CODE handoff from the management bot's /invite generate DM (Extend Membership button). - \\
  // - sanitised to the same alphanumeric+16-char shape the form's onChange enforces so a tampered     - \\
  // - link can't bypass input validation.                                                              - \\
  const __search_params  = useSearchParams()
  const __url_invite     = (__search_params.get('invite') ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 16)

  const [invite_code,    set_invite_code]    = useState(__url_invite)
  const [invite_status,  set_invite_status]  = useState<'idle' | 'loading' | 'success' | 'error'>('idle')
  const [invite_msg,     set_invite_msg]     = useState('')
  const [invite_history, set_invite_history] = useState<{ plan: string; plan_raw: account_plan; invited_at: string; invited_by: string; invite_code: string }[]>([])
  const [history_loaded, set_history_loaded] = useState(false)
  const [downgrade_preview, set_downgrade_preview] = useState<__redeem_preview | null>(null)
  const downgrade_state = useOverlayState()

  // - 3-day extend window. server gates this authoritatively (EXTEND_TOO_EARLY 403); UI just         - \\
  // - disables the button + shows a hint so the user knows when it'll open. paid + still-valid only; - \\
  // - free + expired accounts can redeem at any time (recovery path).                                 - \\
  const __now_s              = Math.floor(Date.now() / 1000)
  const __expiry_s           = account?.expiry_date_unix ?? 0
  const __is_paid_plan       = !!account && account.plan !== 'free'
  const __days_to_exp        = __is_paid_plan && __expiry_s > __now_s ? (__expiry_s - __now_s) / __SECONDS_PER_DAY : 0
  const __extend_locked      = __is_paid_plan && __expiry_s > __now_s && __days_to_exp > __EXTEND_WINDOW_DAYS
  const __extend_opens_at    = __extend_locked ? __expiry_s - (__EXTEND_WINDOW_DAYS * __SECONDS_PER_DAY) : 0

  // - load invite history once — AbortController prevents double-fetch in StrictMode. server response - \\
  // - envelope is { success, data: { history }, requestid }; reading d.history flat (the old shape)   - \\
  // - silently returned no rows even when the account had a populated invite_history jsonb column.    - \\
  useEffect(() => {
    if (!user?.sub) return
    const controller = new AbortController()
    fetch(`/api/v3/accounts/${user.sub}/invite-history`, { signal: controller.signal })
      .then(r => r.ok ? r.json() : null)
      .then((d: { success?: boolean; data?: { history?: { invite_code: string; plan: string; invited_by: string; redeemed_at: number }[] } } | null) => {
        const rows = d?.data?.history
        if (!rows) return
        set_invite_history(rows.map(row => ({
          plan       : plan_label(row.plan as account_plan),
          plan_raw   : row.plan as account_plan,
          invite_code: row.invite_code,
          invited_by : row.invited_by,
          invited_at : row.redeemed_at
            ? new Date(row.redeemed_at * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
            : '—',
        })))
      })
      .catch(err => { if (err.name !== 'AbortError') console.error(err) })
      .finally(() => set_history_loaded(true))
    return () => controller.abort()
  }, [user?.sub])

  /**
   * @description core redeem POST. shared by initial Redeem click and the modal's Confirm Downgrade
   *   click so the two-phase flow doesn't fork. on a preview response (server detected a downgrade
   *   without confirm_downgrade=true) the modal opens; otherwise success/error gets surfaced inline.
   * @param {string} code - sanitised invite code
   * @param {boolean} confirm_downgrade - true on the second POST after the user accepts the preview
   * @returns {Promise<void>}
   */
  async function __submit_redeem(code: string, confirm_downgrade: boolean): Promise<void> {

    if (!user?.sub) return

    set_invite_status('loading')
    try {
      const res = await csrf_fetch(`/api/v3/accounts/${user.sub}/redeem`, {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ invite_code: code, ...(confirm_downgrade ? { confirm_downgrade: true } : {}) }),
      })
      const body = await res.json() as {
        success?: boolean
        data   ?: __redeem_preview | __redeem_success
        error  ?: string
      }

      // - preview branch (downgrade without confirm) — open modal, leave button enabled to retry - \\
      if (res.ok && body.success && body.data && 'requires_confirmation' in body.data && body.data.requires_confirmation === 'downgrade') {
        set_downgrade_preview(body.data)
        downgrade_state.open()
        set_invite_status('idle')
        return
      }

      // - success branch — update both plan AND expiry so sidebar plan chip + "Ends At" - \\
      // - row refresh immediately. without expiry_date_unix the layout's account state    - \\
      // - keeps the old expiry and the date strip stays stale.                            - \\
      if (res.ok && body.success && body.data && 'plan' in body.data && body.data.plan) {
        const new_plan   = body.data.plan as account_detail['plan']
        const new_expiry = (body.data as __redeem_success).expiry_date_unix
        on_account_update({ plan: new_plan, expiry_date_unix: new_expiry })
        set_invite_history(prev => [{
          plan       : plan_label(new_plan),
          plan_raw   : new_plan,
          invite_code: code,
          invited_at : new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
          invited_by : body.data && 'invited_by' in body.data ? body.data.invited_by : 'Unknown',
        }, ...prev])
        set_invite_code('')
        set_invite_status('success')
        const extra = body.data.extra_days_carried > 0 ? ` (${body.data.extra_days_carried} bonus days carried over)` : ''
        set_invite_msg(`Plan changed to ${plan_label(new_plan)}${extra}.`)
        set_downgrade_preview(null)
        downgrade_state.close()
        return
      }

      // - error branch - \\
      set_invite_status('error')
      set_invite_msg(body.error ?? 'Invalid or expired invite code.')
      set_downgrade_preview(null)
      downgrade_state.close()
    } catch {
      set_invite_status('error')
      set_invite_msg('Something went wrong. Please try again.')
      set_downgrade_preview(null)
      downgrade_state.close()
    }

  }

  const registered_at = fmt_date(account?.reg_date_unix)
  const ends_at       = fmt_date(account?.expiry_date_unix)

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2.5">
        <WalletMoney size={16} color="currentColor" weight="Bold" className="text-foreground/45" />
        <span className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
          Billing
        </span>
      </div>

      {/* - current plan card - */}
      <Card>
        <div className="px-5 py-5 flex flex-row items-center justify-between gap-4">
          <div>
            <p className="text-[12.5px] font-medium text-foreground/30 mb-2" style={{ letterSpacing: '-0.25px' }}>Current plan</p>
            {account_loading
              ? <Skeleton className="w-20 h-6 rounded-lg" />
              : <p className={cn('text-[22px] font-medium tracking-tight leading-none', get_plan_chip_color(account) || 'text-foreground/90')}>{plan}</p>
            }
          </div>
          <Button
            size     ="sm"
            variant  ="secondary"
            className="shrink-0"
            onPress  ={() => window.open('https://discord.gg/qeMAFDWrn6', '_blank', 'noopener')}
          >
            Explore plans
          </Button>
        </div>
      </Card>

      {/* - plan dates - */}
      <Card>
        <div className="divide-y divide-border/50 overflow-hidden">
          <div className="flex items-center gap-4 px-4 py-2.5">
            <div className="flex items-center gap-2.5 w-32 shrink-0">
              <span className="text-foreground/25 shrink-0">
                <ClockCircle size={13} color="currentColor" weight="Bold" />
              </span>
              <span className="text-[13px] text-foreground/35">Registered At</span>
            </div>
            {account_loading
              ? <Skeleton className="w-24 h-3.5 rounded" />
              : <span className="text-[13px] text-foreground/75">{registered_at}</span>
            }
          </div>
          <div className="flex items-center gap-4 px-4 py-2.5">
            <div className="flex items-center gap-2.5 w-32 shrink-0">
              <span className="text-foreground/25 shrink-0">
                <Calendar size={13} color="currentColor" weight="Bold" />
              </span>
              <span className="text-[13px] text-foreground/35">Ends At</span>
            </div>
            {account_loading
              ? <Skeleton className="w-24 h-3.5 rounded" />
              : <span className={cn('text-[13px]', ends_at === 'Never' ? 'text-foreground/30 italic' : 'text-foreground/75')}>{ends_at}</span>
            }
          </div>
        </div>
      </Card>

      {/* - extend membership - */}
      <Card>
        <Card.Header>
          <p className="text-[13px] font-medium text-foreground/50">Extend Membership</p>
          <p className="text-[12px] text-foreground/30 mt-0.5">
            {__extend_locked
              ? `Extend opens 3 days before your plan ends — available from ${new Date(__extend_opens_at * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}.`
              : 'Enter an invite code below to redeem'}
          </p>
        </Card.Header>
        <Separator />
        <Card.Content>
          <TextField name="invite_code" variant="secondary" className="w-full space-y-1.5" isInvalid={invite_status === 'error'}>
            <Label className="text-[11px] text-foreground/35">Invite Code</Label>
            <div className="flex items-center gap-2">
              <Input
                value={invite_code}
                onChange={e => {
                  set_invite_code((e as React.ChangeEvent<HTMLInputElement>).target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 16))
                  set_invite_status('idle')
                }}
                placeholder="vo7PA5f7TIhawpjI"
                className="flex-1"
                disabled={__extend_locked}
              />
              <LoadingButton
                variant="secondary"
                size="sm"
                is_pending={invite_status === 'loading'}
                isDisabled={invite_status === 'loading' || !invite_code.trim() || __extend_locked}
                onPress={() => __submit_redeem(invite_code.trim().toUpperCase(), false)}
              >
                Redeem
              </LoadingButton>
            </div>
            {invite_status === 'success' && <Description className="text-success">{invite_msg}</Description>}
            {invite_status === 'error'   && <FieldError>{invite_msg}</FieldError>}
          </TextField>
        </Card.Content>
      </Card>

      {/* - downgrade confirmation modal - */}
      <AlertDialog isOpen={downgrade_state.isOpen} onOpenChange={downgrade_state.setOpen}>
        <AlertDialog.Backdrop>
          <AlertDialog.Container size="xs">
            <AlertDialog.Dialog>
              <AlertDialog.CloseTrigger />
              <AlertDialog.Header>
                <AlertDialog.Icon className="bg-warning/10 text-warning">
                  <DangerCircle size={20} weight="Bold" />
                </AlertDialog.Icon>
                <AlertDialog.Heading>Confirm Downgrade</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                {downgrade_preview && (
                  <div className="space-y-2 text-[13px] text-foreground/70 leading-relaxed">
                    <p>
                      You&apos;re currently on <span className="font-medium text-foreground">{plan_label(downgrade_preview.current_plan)}</span>
                      {' '}with{' '}
                      <span className="font-medium text-foreground">
                        {Math.max(0, Math.round((downgrade_preview.current_expiry_unix - Math.floor(Date.now() / 1000)) / __SECONDS_PER_DAY))} days
                      </span>
                      {' '}left. This code will switch you to <span className="font-medium text-foreground">{plan_label(downgrade_preview.new_plan)}</span>.
                    </p>
                    <div className="text-[12px] text-foreground/45 bg-foreground/5 rounded-md px-3 py-2 space-y-0.5">
                      <div className="flex justify-between"><span>Base from code</span><span className="text-foreground/70">{downgrade_preview.base_duration_days} days</span></div>
                      <div className="flex justify-between"><span>Carryover from current plan</span><span className="text-foreground/70">+{downgrade_preview.extra_days_carried} days</span></div>
                      <div className="flex justify-between pt-1 border-t border-foreground/10"><span className="text-foreground/60">New expiry</span><span className="font-medium text-foreground">{new Date(downgrade_preview.projected_expiry_unix * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</span></div>
                    </div>
                    <p className="text-[11px] text-foreground/35">
                      Carryover is proportional to the value gap between tiers — you keep less than a full day for each remaining day on the higher plan.
                    </p>
                  </div>
                )}
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button
                  slot     ="close"
                  variant  ="secondary"
                  onPress  ={() => { set_downgrade_preview(null); downgrade_state.close() }}
                >
                  Cancel
                </Button>
                <LoadingButton
                  variant   ="primary"
                  is_pending={invite_status === 'loading'}
                  isDisabled={invite_status === 'loading'}
                  onPress   ={() => downgrade_preview && __submit_redeem(invite_code.trim().toUpperCase(), true)}
                >
                  Confirm Downgrade
                </LoadingButton>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>

      {/* - invite history - */}
      <Card>
        <Card.Header>
          <p className="text-[13px] font-medium text-foreground/50">Invite history</p>
        </Card.Header>
        <Separator />
        {!history_loaded ? (
          <Card.Content className="p-0 divide-y divide-border/50 overflow-hidden">
            {[0, 1, 2].map(i => (
              <div key={i} className="px-5 py-3.5 flex items-center gap-3.5">
                <div className="w-9 h-9 rounded-lg bg-foreground/10 animate-pulse shrink-0" />
                <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-4">
                    <div className="h-3.5 w-20 rounded bg-foreground/10 animate-pulse" />
                    <div className="h-3 w-24 rounded bg-foreground/10 animate-pulse" />
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <div className="h-3 w-32 rounded bg-foreground/10 animate-pulse" />
                    <div className="h-3 w-28 rounded bg-foreground/10 animate-pulse" />
                  </div>
                </div>
              </div>
            ))}
          </Card.Content>
        ) : invite_history.length === 0 ? (
          <Card.Content className="text-center py-6">
            <p className="text-[12px] text-foreground/20">No invite history</p>
          </Card.Content>
        ) : (
          <Card.Content className="p-0 divide-y divide-border/50 overflow-hidden">
            {invite_history.map((row, i) => {
              const asset = __plan_asset[row.plan_raw]
              return (
                <div key={i} className="px-5 py-3.5 flex items-center gap-3.5">
                  {asset ? (
                    <img
                      src       ={asset}
                      alt       ={row.plan}
                      width     ={36}
                      height    ={36}
                      className ="w-9 h-9 rounded-lg object-contain shrink-0"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-lg bg-foreground/5 shrink-0" aria-hidden />
                  )}
                  <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-[13px] font-medium text-foreground/75">{row.plan}</span>
                      <span className="text-[12px] text-foreground/30">{row.invited_at}</span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-[12px] text-foreground/35 truncate">
                        Invited by{' '}
                        <span className="text-foreground/55 font-medium">{row.invited_by}</span>
                      </span>
                      <span className="text-[11px] text-foreground/20 font-mono truncate max-w-50 shrink-0">
                        {row.invite_code}
                      </span>
                    </div>
                  </div>
                </div>
              )
            })}
          </Card.Content>
        )}
      </Card>

      {/* - upgrade prompt — hidden for paid plans - */}
      {!is_paid && (
        <Card>
          <div className="px-5 py-5 flex flex-row items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-[14px] font-medium tracking-tight text-foreground/85 mb-1">Looking to upgrade?</p>
              <p className="text-[12px] text-foreground/35 leading-relaxed max-w-xs">
                See what you unlock on Pro or Max, and start a 7-day free trial.
              </p>
            </div>
            <Button
              size     ="sm"
              className="shrink-0"
              onPress  ={() => window.open('https://discord.gg/qeMAFDWrn6', '_blank', 'noopener')}
            >
              See plans
            </Button>
          </div>
        </Card>
      )}
    </div>
  )

}
