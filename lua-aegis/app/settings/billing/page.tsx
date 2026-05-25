'use client'

// - billing settings tab — current plan + extend membership + invite history - \\
import { useState, useEffect, Suspense } from 'react'
import { useSearchParams }              from 'next/navigation'
import { cn, csrf_fetch }               from '@/lib/utils'
import { useSettingsContext }            from '../_context'
import { fmt_date, get_plan_chip_color } from '../_shared'
import { plan_label }                    from '@/lib/plan_limits'

import { Button, LoadingButton }         from '@hui-component/button'
import { Card }                          from '@hui-component/card'
import { Separator }                     from '@hui-component/separator'
import { Skeleton }                      from '@hui-component/skeleton'
import { Input, TextField }              from '@hui-component/input'
import { Label, Form, Description, FieldError } from '@heroui/react'

import { WalletMoney, ClockCircle,
         Calendar }                      from '@solar-icons/react'

import type { account_detail }           from '@/models'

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

  const { user, account, account_loading, on_plan_update } = useSettingsContext()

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
  const [invite_history, set_invite_history] = useState<{ plan: string; invited_at: string; invited_by: string; invite_code: string }[]>([])
  const [history_loaded, set_history_loaded] = useState(false)

  // - load invite history once — AbortController prevents double-fetch in StrictMode - \\
  useEffect(() => {
    if (!user?.sub) return
    const controller = new AbortController()
    fetch(`/api/v3/accounts/${user.sub}/invite-history`, { signal: controller.signal })
      .then(r => r.ok ? r.json() : null)
      .then((d: { success?: boolean; history?: { invite_code: string; plan: string; invited_by: string; redeemed_at: number }[] } | null) => {
        if (!d?.history) return
        set_invite_history(d.history.map(row => ({
          plan       : plan_label(row.plan as account_detail['plan']),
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

  const registered_at = fmt_date(account?.reg_date_unix)
  const ends_at       = fmt_date(account?.expiry_date_unix)

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2.5">
        <WalletMoney size={16} color="rgba(255,255,255,0.45)" weight="Bold" />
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
            onPress  ={() => window.open('https://discord.gg/getsades', '_blank', 'noopener')}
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
          <p className="text-[12px] text-foreground/30 mt-0.5">Enter an invite code below to redeem</p>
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
              />
              <LoadingButton
                variant="secondary"
                size="sm"
                is_pending={invite_status === 'loading'}
                isDisabled={invite_status === 'loading' || !invite_code.trim()}
                onPress={async () => {
                  if (invite_status === 'loading' || !invite_code.trim() || !user?.sub) return
                  set_invite_status('loading')
                  try {
                    const res  = await csrf_fetch(`/api/v3/accounts/${user.sub}/redeem`, {
                      method : 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body   : JSON.stringify({ invite_code: invite_code.trim().toUpperCase() }),
                    })
                    // - server envelope is { success, data: { plan, invited_by }, requestid } on ok and    - \\
                    // - { success: false, error, code, requestid } on err. previously this destructured a   - \\
                    // - flat shape (`data.plan`, `data.message`) and fell into the error branch on every    - \\
                    // - success — the redeem ACTUALLY worked server-side but the UI showed "Invalid invite" - \\
                    // - because `data.plan` was undefined.                                                    - \\
                    const body = await res.json() as {
                      success?: boolean
                      data   ?: { plan?: string; invited_by?: string }
                      error  ?: string
                    }
                    const new_plan_raw = body.data?.plan
                    if (res.ok && body.success && new_plan_raw) {
                      const new_plan = new_plan_raw as account_detail['plan']
                      on_plan_update(new_plan)
                      set_invite_history(prev => [{
                        plan       : plan_label(new_plan),
                        invite_code: invite_code.trim().toUpperCase(),
                        invited_at : new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
                        invited_by : body.data?.invited_by ?? 'Unknown',
                      }, ...prev])
                      set_invite_code('')
                      set_invite_status('success')
                      set_invite_msg(`Plan upgraded to ${plan_label(new_plan)}.`)
                    } else {
                      set_invite_status('error')
                      set_invite_msg(body.error ?? 'Invalid or expired invite code.')
                    }
                  } catch {
                    set_invite_status('error')
                    set_invite_msg('Something went wrong. Please try again.')
                  }
                }}
              >
                Redeem
              </LoadingButton>
            </div>
            {invite_status === 'success' && <Description className="text-success">{invite_msg}</Description>}
            {invite_status === 'error'   && <FieldError>{invite_msg}</FieldError>}
          </TextField>
        </Card.Content>
      </Card>

      {/* - invite history - */}
      <Card>
        <Card.Header>
          <p className="text-[13px] font-medium text-foreground/50">Invite history</p>
        </Card.Header>
        <Separator />
        {!history_loaded ? (
          <Card.Content className="p-0 divide-y divide-border/50 overflow-hidden">
            {[0, 1, 2].map(i => (
              <div key={i} className="px-5 py-3.5 flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-4">
                  <div className="h-3.5 w-20 rounded bg-foreground/10 animate-pulse" />
                  <div className="h-3 w-24 rounded bg-foreground/10 animate-pulse" />
                </div>
                <div className="flex items-center justify-between gap-4">
                  <div className="h-3 w-32 rounded bg-foreground/10 animate-pulse" />
                  <div className="h-3 w-28 rounded bg-foreground/10 animate-pulse" />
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
            {invite_history.map((row, i) => (
              <div key={i} className="px-5 py-3.5 flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-4">
                  <span className="text-[13px] font-medium text-foreground/75">{row.plan}</span>
                  <span className="text-[12px] text-foreground/30">{row.invited_at}</span>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <span className="text-[12px] text-foreground/35">
                    Invited by{' '}
                    <span className="text-foreground/55 font-medium">{row.invited_by}</span>
                  </span>
                  <span className="text-[11px] text-foreground/20 font-mono truncate max-w-[200px]">
                    {row.invite_code}
                  </span>
                </div>
              </div>
            ))}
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
              onPress  ={() => window.open('https://discord.gg/getsades', '_blank', 'noopener')}
            >
              See plans
            </Button>
          </div>
        </Card>
      )}
    </div>
  )

}
