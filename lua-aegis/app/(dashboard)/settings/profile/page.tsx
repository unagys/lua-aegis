'use client'

// - profile settings tab — discord account info + api key - \\
import { useState, useEffect }       from 'react'
import { cn, csrf_fetch, api_url }   from '@/lib/utils'
import { useSettingsContext }         from '../_context'
import { useWorkspace }               from '@/components/layout/workspace_provider'
import { ExecutionResetDialog }       from '@/components/executions/execution_reset_dialog'
import { fmt_date, get_plan_chip_color } from '../_shared'
// - avatar card hidden (backup — uncomment this import + the <AvatarCard/> below to restore) - \\
// import { AvatarCard }                  from './_avatar_card'

import { Card }                      from '@hui-component/card'
import { Skeleton }                  from '@hui-component/skeleton'
import { Popover }                   from '@hui-component/popover'
import { Button }                    from '@hui-component/button'
import { AlertDialog,
         useOverlayState }           from '@hui-component/alert-dialog'

import { UserRounded, Key,
         Letter, WalletMoney,
         ClockCircle, Server,
         Eye, EyeClosed,
         Copy, Restart,
         QuestionSquare,
         DangerTriangle }            from '@solar-icons/react'

// - PROFILE ROW - \\

type solar_icon = React.ComponentType<{
  size   ?: number
  color  ?: string
  weight ?: 'Bold' | 'Linear' | 'Outline' | 'BoldDuotone'
}>

/**
 * @description single profile info row — icon + label + value
 * @param {{ Icon, label, value, mono? }} props
 * @returns {JSX.Element}
 */
function ProfileRow({ Icon, label, value, mono }: {
  Icon : solar_icon
  label: string
  value: string
  mono?: boolean
}) {
  return (
    <div className="flex items-center gap-4 px-4 py-2.5">
      <div className="flex items-center gap-2.5 w-32 shrink-0">
        <span className="text-foreground/25 shrink-0">
          <Icon size={13} color="currentColor" weight="Bold" />
        </span>
        <span className="text-[13px] text-foreground/40">{label}</span>
      </div>
      <span className={cn('text-[13px] text-foreground/75 truncate', mono && 'font-mono')}>
        {value}
      </span>
    </div>
  )
}

// - PAGE - \\

/**
 * @description profile settings page — discord info + api key credential
 * @returns {JSX.Element}
 */
export default function ProfilePage() {
  const { user, account, account_loading } = useSettingsContext()
  const { active, can }                    = useWorkspace()
  const member_since                       = fmt_date(account?.reg_date_unix)

  // - moved here from the Analytics header. workspace-wide execution reset — owner / account-scope only. - \\
  const can_clear_executions = can('executions_clear') && (active?.is_owner || active?.scope_type === 'account')

  const __ROTATE_COOLDOWN_MS = 12 * 60 * 60 * 1000

  const [api_key,        set_api_key]        = useState<string | null>(null)
  const [rotated_at,     set_rotated_at]     = useState<number>(0)
  const [api_key_reveal, set_api_key_reveal] = useState(false)
  const [api_key_copied, set_api_key_copied] = useState(false)
  const [api_key_busy,   set_api_key_busy]   = useState(false)
  const [now_ms,         set_now_ms]         = useState<number>(() => Date.now())
  const [rotate_error,   set_rotate_error]   = useState<string | null>(null)
  const regenerate_state                     = useOverlayState()

  // - sync api key from account details (loaded by settings layout) - \\
  useEffect(() => {
    if (account_loading) return
    const key = account?.account_id ?? null
    set_api_key(key && key.length > 0 ? key : null)
  }, [account_loading, account?.account_id])

  // - tick every minute so cooldown countdown updates without manual refresh - \\
  useEffect(() => {
    const id = setInterval(() => set_now_ms(Date.now()), 60_000)
    return () => clearInterval(id)
  }, [])

  // - cooldown derived state - \\
  const cooldown_remaining_ms = rotated_at > 0 ? Math.max(0, __ROTATE_COOLDOWN_MS - (now_ms - rotated_at)) : 0
  const on_cooldown           = cooldown_remaining_ms > 0
  const cooldown_label        = (() => {
    if (!on_cooldown) return null
    const total_min = Math.ceil(cooldown_remaining_ms / 60_000)
    const hours     = Math.floor(total_min / 60)
    const minutes   = total_min % 60
    if (hours <= 0) return `${minutes}m`
    return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`
  })()

  const handle_regenerate_key = async () => {
    if (api_key_busy || on_cooldown) return
    set_api_key_busy(true)
    set_rotate_error(null)
    try {
      const res  = await csrf_fetch('/api/v3/developers/apikey', { method: 'POST' })
      const data = await res.json() as { data?: { key?: string; rotated_at?: number }; remaining_ms?: number; message?: string }
      if (res.ok && data.data?.key && typeof data.data.rotated_at === 'number') {
        set_api_key(data.data.key)
        set_rotated_at(data.data.rotated_at)
        set_now_ms(Date.now())
        set_api_key_reveal(true)
      } else if (res.status === 429 && typeof data.remaining_ms === 'number') {
        // - server confirms cooldown — sync rotated_at from remaining - \\
        set_rotated_at(Date.now() - (__ROTATE_COOLDOWN_MS - data.remaining_ms))
        set_now_ms(Date.now())
        set_rotate_error(data.message ?? 'Cooldown active — try again later.')
      } else {
        set_rotate_error(data.message ?? 'Could not regenerate. Please try again.')
      }
    } catch {
      set_rotate_error('Could not regenerate. Please try again.')
    } finally {
      set_api_key_busy(false)
    }
  }

  const handle_copy_key = () => {
    if (!api_key) return
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(api_key).then(() => {
        set_api_key_copied(true)
        setTimeout(() => set_api_key_copied(false), 1500)
      }).catch(() => {})
    } else {
      // - fallback for http / non-secure context - \\
      const el = document.createElement('textarea')
      el.value = api_key
      el.style.position = 'fixed'
      el.style.opacity  = '0'
      document.body.appendChild(el)
      el.focus()
      el.select()
      document.execCommand('copy')
      document.body.removeChild(el)
      set_api_key_copied(true)
      setTimeout(() => set_api_key_copied(false), 1500)
    }
  }

  // - show first 6 chars + dots when masked, full when revealed - \\
  const display_key = api_key
    ? api_key_reveal
      ? api_key
      : `${api_key.slice(0, 6)}${'•'.repeat(26)}`
    : ''

  return (
    <div className="space-y-5">
      {/* - avatar card hidden (backup) — uncomment to restore - */}
      {/* <AvatarCard /> */}

      <div className="flex items-center gap-2.5">
        <UserRounded size={16} color="currentColor" weight="Bold" className="text-foreground/45" />
        <span className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
          Profile
        </span>
      </div>

      <Card>
        <div className="divide-y divide-border/50 overflow-hidden">
          <ProfileRow
            Icon={UserRounded}
            label="Username"
            value={user
              ? user.handle
                ? `${user.username} (@${user.handle})`
                : user.username
              : '—'
            }
          />

          {/* - email row - */}
          {account?.email ? (
            <ProfileRow Icon={Letter} label="Email" value={account.email} />
          ) : user?.email ? (
            <ProfileRow Icon={Letter} label="Email" value={user.email} />
          ) : (
            <div className="flex items-center gap-4 px-4 py-2.5">
              <div className="flex items-center gap-2.5 w-32 shrink-0">
                <span className="text-foreground/25 shrink-0">
                  <Letter size={13} color="currentColor" weight="Bold" />
                </span>
                <span className="text-[13px] text-foreground/40">Email</span>
              </div>
              <span className="text-[13px] text-foreground/30 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0">
                Not loaded —{' '}
                <a
                  href={api_url('/api/v3/auth/by-discord?return=/settings/profile')}
                  className="text-foreground/50 underline underline-offset-2 hover:text-foreground/80 transition-colors whitespace-nowrap"
                >
                  sign in again
                </a>
              </span>
            </div>
          )}

          {/* - api key row - */}
          <div className="flex items-center gap-4 px-4 py-2.5">
            <div className="flex items-center gap-2.5 w-32 shrink-0">
              <span className="text-foreground/25 shrink-0">
                <Key size={13} color="currentColor" weight="Bold" />
              </span>
              <span className="text-[13px] text-foreground/40">Login Key</span>
              <Popover>
                <Popover.Trigger>
                  <button type="button" aria-label="Login Key info" className="flex items-center text-foreground/35 hover:text-foreground/65 transition-colors">
                    <QuestionSquare size={15} color="currentColor" weight="Linear" />
                  </button>
                </Popover.Trigger>
                <Popover.Content className="max-w-60" placement="top">
                  <Popover.Dialog>
                    <Popover.Heading className="text-sm font-medium">What is the Login Key?</Popover.Heading>
                    <p className="mt-1.5 text-xs text-foreground/50 leading-relaxed">
                      Signs you in to the dashboard and the Discord bot (paste into <code>/login</code>). <strong>Not</strong> for HTTP API calls — use an API Token from Settings → API Tokens for that. Regenerating immediately revokes the old key.
                    </p>
                  </Popover.Dialog>
                </Popover.Content>
              </Popover>
            </div>

            {account_loading ? (
              <Skeleton className="w-48 h-3.5 rounded" />
            ) : !api_key ? (
              <span className="text-[13px] text-foreground/30 italic flex-1 min-w-0">
                Sign in again to load your key
              </span>
            ) : (
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <code className="text-[13px] text-foreground/75 font-mono truncate">
                  {display_key}
                </code>
                <button
                  aria-label={api_key_reveal ? 'Hide login key' : 'Reveal login key'}
                  onClick={() => set_api_key_reveal(v => !v)}
                  className="shrink-0 w-7 h-7 rounded-lg flex items-center justify-center hover:bg-foreground/[0.06] transition-colors"
                >
                  {api_key_reveal
                    ? <EyeClosed size={13} color="currentColor" weight="Bold" className="text-foreground/50" />
                    : <Eye       size={13} color="currentColor" weight="Bold" className="text-foreground/50" />
                  }
                </button>
                <button
                  aria-label="Copy login key"
                  onClick={handle_copy_key}
                  className="shrink-0 w-7 h-7 rounded-lg flex items-center justify-center hover:bg-foreground/[0.06] transition-colors"
                >
                  <Copy size={13} color={api_key_copied ? 'rgb(34,197,94)' : 'currentColor'} weight="Bold" className="text-foreground/50" />
                </button>
                <button
                  aria-label={on_cooldown ? `Cooldown — ${cooldown_label} remaining` : 'Regenerate login key'}
                  title={on_cooldown ? `Cooldown — ${cooldown_label} remaining` : 'Regenerate login key'}
                  onClick={() => { if (!api_key_busy && !on_cooldown) regenerate_state.open() }}
                  disabled={api_key_busy || on_cooldown}
                  className="shrink-0 w-7 h-7 rounded-lg flex items-center justify-center hover:bg-foreground/[0.06] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Restart size={13} color="currentColor" weight="Bold" className="text-foreground/50" />
                </button>
                {on_cooldown && (
                  <span className="text-[11px] text-foreground/30 shrink-0 font-mono">
                    {cooldown_label}
                  </span>
                )}
              </div>
            )}
          </div>
          {rotate_error && (
            <div className="px-4 py-1.5">
              <p className="text-[11px] text-danger/80">{rotate_error}</p>
            </div>
          )}

          <div className="flex items-center gap-4 px-4 py-2.5">
            <div className="flex items-center gap-2.5 w-32 shrink-0">
              <span className="text-foreground/25 shrink-0">
                <WalletMoney size={13} color="currentColor" weight="Bold" />
              </span>
              <span className="text-[13px] text-foreground/40">Plan</span>
            </div>
            {account_loading
              ? <Skeleton className="w-14 h-3.5 rounded" />
              : <span className={cn('text-[13px] font-medium', get_plan_chip_color(account) || 'text-foreground/75')}>
                  {account ? account.plan.charAt(0).toUpperCase() + account.plan.slice(1) : '—'}
                </span>
            }
          </div>
          <ProfileRow Icon={ClockCircle} label="Member since" value={account_loading ? '…' : member_since} />
          {account && (
            <ProfileRow Icon={Server} label="Region" value={account.server_region} mono />
          )}
        </div>
      </Card>

      <p className="text-[12px] text-foreground/20">
        The Login Key signs you in to the dashboard and the Discord bot (<code>/login</code>) — keep it secret, regenerating revokes the old one immediately. For HTTP API calls, use an <a href="/settings/api_tokens" className="underline hover:text-foreground/45">API Token</a> instead.
      </p>

      {/* - executions — workspace-wide logical reset, moved here from the Analytics header - */}
      {can_clear_executions && (
        <>
          <div className="flex items-center gap-2.5 pt-3">
            <Restart size={16} color="currentColor" weight="Bold" className="text-foreground/45" />
            <span className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
              Executions
            </span>
          </div>

          <Card>
            <div className="flex items-center justify-between gap-4 px-4 py-3.5">
              <div className="min-w-0">
                <p className="text-[13px] text-foreground/80">Clear executions</p>
                <p className="mt-0.5 text-[12px] text-foreground/40 leading-relaxed">
                  Reset the execution counter for your whole workspace to zero. Users, keys, and scripts are untouched; raw activity stays in Audit.
                </p>
              </div>
              <ExecutionResetDialog
                scope_type ="workspace"
                target_name={active?.owner_name ?? user?.username ?? 'your workspace'}
              />
            </div>
          </Card>
        </>
      )}

      {/* - regenerate api key confirm dialog - */}
      <AlertDialog isOpen={regenerate_state.isOpen} onOpenChange={regenerate_state.setOpen}>
        <AlertDialog.Backdrop>
          <AlertDialog.Container size="sm">
            <AlertDialog.Dialog>
              <AlertDialog.CloseTrigger aria-label="Close" />
              <AlertDialog.Header>
                <AlertDialog.Icon className="bg-warning/10 text-warning">
                  <DangerTriangle size={20} color="currentColor" weight="Bold" />
                </AlertDialog.Icon>
                <AlertDialog.Heading>Regenerate login key?</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <p className="text-[13px] text-foreground/55 leading-relaxed">
                  Regenerating immediately revokes your current login key. <span className="text-foreground/80 font-medium">Everything authenticated with it will be signed out</span>:
                </p>
                <ul className="text-[13px] text-foreground/45 mt-2.5 space-y-1 list-disc pl-5">
                  <li>All dashboard sign-ins using this key</li>
                  <li>All Discord servers logged in to the bot with this key</li>
                </ul>
                <p className="text-[12px] text-foreground/35 mt-3 leading-relaxed">
                  You&apos;ll need to re-authenticate everything with the new key. This action cannot be undone.
                </p>
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button slot="close" variant="secondary">Cancel</Button>
                <Button
                  slot="close"
                  variant="danger"
                  isDisabled={api_key_busy}
                  onPress={handle_regenerate_key}
                >
                  {api_key_busy ? 'Regenerating...' : 'Regenerate'}
                </Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>
    </div>
  )
}
