'use client'

// - end-user invite-rewards page. reuses the auth shell (headline suppressed — this is a community owner - \\
// - surface, not first-party marketing). shows the owner's Rules & Requirements + reward terms, a Discord - \\
// - sign-in, then the personal invite link and a SEPARATE progress block once signed in.                 - \\

import { useCallback, useEffect, useState } from 'react'
import { UsersGroupRounded, Copy, CheckCircle,
         Gift, ShieldCheck, ClockCircle,
         Wallet, Ranking }                  from '@solar-icons/react'
import { AuthShell, AuthHeading, AuthPill,
         AuthSoftLink }                     from '@/app/(auth)/_auth_shell'
import { invite_currency_format_minor,
         invite_default_cash_currency }     from '@/lib/invite/currency'

interface invite_public_config {
  slug         : string
  slug_token   : string
  project_name : string | null
  qualify_mode : 'join' | 'redeem' | 'redeem_exec'
  reward_type  : 'whitelist_days' | 'free_key' | 'discord_role' | 'points' | 'cash'
  reward_amount: number
  per_inviter_cap             : number
  min_invitee_account_age_days: number
  milestones   : { count: number; bonus: number }[]
  rules_text   : string | null
  reward_currency     ?: 'points' | 'cash'
  cash_currency_code  ?: string
  rate_per_invite     ?: number
  redeem_reward_type  ?: 'whitelist_days' | 'free_key' | 'discord_role'
  points_per_unit     ?: number
  payout_enabled      ?: boolean
  min_payout_threshold?: number
  maturation_days     ?: number
  budget_exhausted    ?: boolean
}

interface invite_me {
  authed  : boolean
  visitor?: { discord_id: string; username: string; avatar: string | null }
  progress?: { qualified: number; pending: number; reward_earned: number; reward_unit: string; cap: number }
  wallet  ?: { balance: number; lifetime_earned: number; currency: string; currency_code?: string | null; matured: number } | null
  invite  ?: { code: string; url: string } | null
}

interface invite_leaderboard_entry {
  rank           : number
  username       : string
  avatar_url     : string | null
  qualified_count: number
  lifetime_earned: number
  is_you         : boolean
}

/**
 * @description human phrase for a reward unit + amount.
 * @param {invite_public_config['reward_type']} type
 * @param {number} amount
 * @param {string} cash_currency_code
 * @returns {string}
 */
function reward_phrase(type: invite_public_config['reward_type'], amount: number, cash_currency_code: string): string {

  if (type === 'whitelist_days') return `+${amount} whitelist day${amount === 1 ? '' : 's'}`
  if (type === 'discord_role')   return 'a reward role'
  if (type === 'points')         return `+${amount} point${amount === 1 ? '' : 's'}`
  if (type === 'cash')           return `+${invite_currency_format_minor(amount, cash_currency_code)} in credit`
  return 'a free key'

}

/**
 * @description when the reward pays out, in plain words.
 * @param {invite_public_config['qualify_mode']} mode
 * @returns {string}
 */
function qualify_phrase(mode: invite_public_config['qualify_mode']): string {

  if (mode === 'join') return 'once your friend joins the server'
  return 'once your friend redeems a key'

}

export default function InviteClient({ slug, slug_token, config, not_found }: {
  slug      : string
  slug_token: string
  config   ?: invite_public_config
  not_found ?: boolean
}) {

  const [me, set_me]         = useState<invite_me | null>(null)
  const [busy, set_busy]     = useState(false)
  const [copied, set_copied] = useState(false)
  const [error, set_error]   = useState<string | null>(null)
  const [board, set_board]   = useState<invite_leaderboard_entry[] | null>(null)
  const [act_busy, set_act]  = useState(false)
  const [notice, set_notice] = useState<string | null>(null)

  const load_me = useCallback(async () => {

    if (!slug_token) return
    try {
      const res  = await fetch(`/api/v3/invites/me?token=${encodeURIComponent(slug_token)}`, { credentials: 'include' })
      const json = await res.json()
      if (json?.success) set_me(json.data as invite_me)
    } catch {
      // - transient — the sign-in state just stays as-is. - \\
    }

  }, [slug_token])

  useEffect(() => { void load_me() }, [load_me])

  // - leaderboard is public — load it regardless of sign-in state. - \\
  useEffect(() => {
    if (!slug_token) return
    void (async () => {
      try {
        const res  = await fetch(`/api/v3/invites/leaderboard?token=${encodeURIComponent(slug_token)}`, { credentials: 'include' })
        const json = await res.json()
        if (json?.success) set_board(json.data.entries as invite_leaderboard_entry[])
      } catch {
        // - non-fatal — the leaderboard section just stays hidden. - \\
      }
    })()
  }, [slug_token])

  const create_link = useCallback(async () => {

    set_busy(true)
    set_error(null)
    try {
      const res  = await fetch(`/api/v3/invites/link?token=${encodeURIComponent(slug_token)}`, { method: 'POST', credentials: 'include' })
      const json = await res.json()
      if (json?.success) {
        set_me(prev => prev ? { ...prev, invite: json.data } : prev)
      } else {
        set_error(json?.error ?? 'Could not create an invite link')
      }
    } catch {
      set_error('Could not create an invite link')
    } finally {
      set_busy(false)
    }

  }, [slug_token])

  const redeem = useCallback(async (units: number) => {

    set_act(true)
    set_notice(null)
    set_error(null)
    try {
      const res  = await fetch(`/api/v3/invites/wallet/redeem?token=${encodeURIComponent(slug_token)}`, {
        method : 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ units }),
      })
      const json = await res.json()
      if (json?.success) { set_notice('Redeemed — your reward is on the way.'); void load_me() }
      else set_error(json?.error ?? 'Could not redeem right now')
    } catch {
      set_error('Could not redeem right now')
    } finally {
      set_act(false)
    }

  }, [slug_token, load_me])

  const request_payout = useCallback(async (amount: number) => {

    set_act(true)
    set_notice(null)
    set_error(null)
    try {
      const res  = await fetch(`/api/v3/invites/payout/request?token=${encodeURIComponent(slug_token)}`, {
        method : 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ amount }),
      })
      const json = await res.json()
      if (json?.success) { set_notice('Payout requested — the owner will settle it shortly.'); void load_me() }
      else set_error(json?.error ?? 'Could not request a payout right now')
    } catch {
      set_error('Could not request a payout right now')
    } finally {
      set_act(false)
    }

  }, [slug_token, load_me])

  const copy_link = useCallback(async (url: string) => {

    try {
      await navigator.clipboard.writeText(url)
      set_copied(true)
      setTimeout(() => set_copied(false), 1600)
    } catch {
      // - clipboard blocked — the link is still selectable in the field. - \\
    }

  }, [])

  // !!! NOT FOUND !!! \\
  if (not_found || !config) {
    return (
      <AuthShell headline={null}>
        <AuthHeading title="Invite not found" subtitle="This invite link is inactive or no longer exists." />
        <AuthSoftLink href="/">Back to home</AuthSoftLink>
      </AuthShell>
    )
  }

  const authed  = me?.authed === true
  const invite  = me?.invite ?? null
  const is_econ = config.reward_type === 'points' || config.reward_type === 'cash'
  const per_invite = is_econ ? (config.rate_per_invite ?? config.reward_amount) : config.reward_amount
  const wallet  = me?.wallet ?? null
  const cash_currency_code = wallet?.currency_code && /^[A-Z]{3}$/.test(wallet.currency_code)
    ? wallet.currency_code
    : config.cash_currency_code && /^[A-Z]{3}$/.test(config.cash_currency_code)
      ? config.cash_currency_code
      : invite_default_cash_currency
  const cap_txt = config.per_inviter_cap > 0 ? `up to ${config.per_inviter_cap} ${config.reward_type === 'whitelist_days' ? 'days' : 'invites'}` : 'no cap'

  return (
    <AuthShell headline={null}>

      <AuthHeading
        title={config.project_name ? `Invite friends to ${config.project_name}` : 'Invite friends, earn rewards'}
        subtitle={`Earn ${reward_phrase(config.reward_type, per_invite, cash_currency_code)} for every friend you bring in — ${qualify_phrase(config.qualify_mode)}.`}
      />

      {/* - reward + requirement chips - */}
      <div className="mb-5 grid grid-cols-1 gap-2">
        <div className="flex items-start gap-2.5 rounded-2xl bg-black/[0.04] rdark:bg-white/[0.06] px-3.5 py-3">
          <Gift size={18} weight="Linear" className="mt-0.5 shrink-0 text-[#1b1b1b] rdark:text-white/80" />
          <div className="text-[13px] leading-relaxed text-[#3a3a3a] rdark:text-white/70">
            <span className="font-medium text-[#1b1b1b] rdark:text-white">{reward_phrase(config.reward_type, per_invite, cash_currency_code)}</span> per qualified invite — {cap_txt}.
          </div>
        </div>
        <div className="flex items-start gap-2.5 rounded-2xl bg-black/[0.04] rdark:bg-white/[0.06] px-3.5 py-3">
          <ShieldCheck size={18} weight="Linear" className="mt-0.5 shrink-0 text-[#1b1b1b] rdark:text-white/80" />
          <div className="text-[13px] leading-relaxed text-[#3a3a3a] rdark:text-white/70">
            Rewards unlock {qualify_phrase(config.qualify_mode)} — self-invites and brand-new accounts don't count.
          </div>
        </div>
        <div className="flex items-start gap-2.5 rounded-2xl bg-black/[0.04] rdark:bg-white/[0.06] px-3.5 py-3">
          <ClockCircle size={18} weight="Linear" className="mt-0.5 shrink-0 text-[#1b1b1b] rdark:text-white/80" />
          <div className="text-[13px] leading-relaxed text-[#3a3a3a] rdark:text-white/70">
            Invited accounts must be at least {config.min_invitee_account_age_days} day{config.min_invitee_account_age_days === 1 ? '' : 's'} old.
          </div>
        </div>
      </div>

      {/* - owner-authored rules - */}
      {config.rules_text && (
        <div className="mb-5">
          <p className="mb-1.5 text-[12px] font-medium text-[#8d8d8d] rdark:text-white/50">Rules &amp; Requirements</p>
          <div className="whitespace-pre-wrap rounded-2xl border border-black/[0.06] rdark:border-white/[0.08] px-3.5 py-3 text-[12.5px] leading-relaxed text-[#4a4a4a] rdark:text-white/60">
            {config.rules_text}
          </div>
        </div>
      )}

      {/* - action: sign in OR link + progress - */}
      {!authed ? (
        <AuthPill
          label="Sign in with Discord"
          loading={false}
          withArrow
          onClick={() => { window.location.href = `/api/v3/invites/oauth/start?token=${encodeURIComponent(slug_token)}` }}
        />
      ) : (
        <>
          {/* - invite link block - */}
          <div className="rounded-2xl bg-black/[0.04] rdark:bg-white/[0.06] px-3.5 py-3.5">
            <p className="mb-2 flex items-center gap-2 text-[12px] font-medium text-[#8d8d8d] rdark:text-white/50">
              <UsersGroupRounded size={15} weight="Linear" /> Your personal invite link
            </p>
            {invite ? (
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={invite.url}
                  className="min-w-0 flex-1 rounded-xl bg-white rdark:bg-white/[0.06] px-3 py-2 text-[13px] text-[#1b1b1b] rdark:text-white/90 outline-none"
                />
                <button
                  onClick={() => copy_link(invite.url)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#2d2d2d] text-white rdark:bg-white rdark:text-[#1a1a1a] transition active:scale-95"
                >
                  {copied ? <CheckCircle size={16} weight="Bold" /> : <Copy size={16} weight="Linear" />}
                </button>
              </div>
            ) : (
              <AuthPill label="Generate my invite link" loading={busy} onClick={create_link} />
            )}
            {error && <p className="mt-2 text-[12px] text-red-500">{error}</p>}
          </div>

          {/* - progress block — a SEPARATE sibling, never merged into the link block - */}
          {me?.progress && (
            <div className="mt-3 rounded-2xl border border-black/[0.06] rdark:border-white/[0.08] px-3.5 py-3.5">
              <p className="mb-2.5 text-[12px] font-medium text-[#8d8d8d] rdark:text-white/50">Your progress</p>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div>
                  <div className="text-[20px] font-medium text-[#1b1b1b] rdark:text-white">{me.progress.qualified}</div>
                  <div className="text-[11px] text-[#9a9a9a] rdark:text-white/40">Qualified</div>
                </div>
                <div>
                  <div className="text-[20px] font-medium text-[#1b1b1b] rdark:text-white">{me.progress.pending}</div>
                  <div className="text-[11px] text-[#9a9a9a] rdark:text-white/40">Pending</div>
                </div>
                <div>
                  <div className="text-[20px] font-medium text-[#1b1b1b] rdark:text-white">
                    {config.reward_type === 'cash'
                      ? invite_currency_format_minor(me.progress.reward_earned, cash_currency_code)
                      : me.progress.reward_earned}
                  </div>
                  <div className="text-[11px] text-[#9a9a9a] rdark:text-white/40">{config.reward_type === 'whitelist_days' ? 'Days earned' : 'Earned'}</div>
                </div>
              </div>
            </div>
          )}

          {/* - wallet block (points / cash economy) — SEPARATE sibling from link + progress. - */}
          {is_econ && wallet && (
            <div className="mt-3 rounded-2xl border border-black/[0.06] rdark:border-white/[0.08] px-3.5 py-3.5">
              <p className="mb-2.5 flex items-center gap-2 text-[12px] font-medium text-[#8d8d8d] rdark:text-white/50">
                <Wallet size={15} weight="Linear" /> Your {config.reward_type === 'cash' ? 'earnings' : 'points'}
              </p>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div>
                  <div className="text-[20px] font-medium text-[#1b1b1b] rdark:text-white">
                    {config.reward_type === 'cash' ? invite_currency_format_minor(wallet.balance, cash_currency_code) : wallet.balance}
                  </div>
                  <div className="text-[11px] text-[#9a9a9a] rdark:text-white/40">Balance</div>
                </div>
                <div>
                  <div className="text-[20px] font-medium text-[#1b1b1b] rdark:text-white">
                    {config.reward_type === 'cash' ? invite_currency_format_minor(wallet.lifetime_earned, cash_currency_code) : wallet.lifetime_earned}
                  </div>
                  <div className="text-[11px] text-[#9a9a9a] rdark:text-white/40">Lifetime</div>
                </div>
                <div>
                  <div className="text-[20px] font-medium text-[#1b1b1b] rdark:text-white">
                    {config.reward_type === 'cash' ? invite_currency_format_minor(wallet.matured, cash_currency_code) : wallet.balance}
                  </div>
                  <div className="text-[11px] text-[#9a9a9a] rdark:text-white/40">{config.reward_type === 'cash' ? 'Matured' : 'Spendable'}</div>
                </div>
              </div>

              {config.budget_exhausted && (
                <p className="mt-2.5 text-[11.5px] text-amber-500">Rewards are paused — the owner&apos;s budget is temporarily used up.</p>
              )}

              <div className="mt-3">
                {config.reward_type === 'points' ? (
                  <AuthPill
                    label={`Redeem 1 ${config.redeem_reward_type === 'whitelist_days' ? 'day' : config.redeem_reward_type === 'free_key' ? 'key' : 'role'} (${config.points_per_unit ?? 1} pts)`}
                    loading={act_busy}
                    onClick={() => redeem(1)}
                  />
                ) : config.payout_enabled ? (
                  <AuthPill
                    label={`Request payout${(config.min_payout_threshold ?? 0) > 0 ? ` (min ${invite_currency_format_minor(config.min_payout_threshold ?? 0, cash_currency_code)})` : ''}`}
                    loading={act_busy}
                    onClick={() => request_payout(Math.max(wallet.matured, config.min_payout_threshold ?? 0))}
                  />
                ) : (
                  <p className="text-[11.5px] text-[#9a9a9a] rdark:text-white/40">Cash payout isn&apos;t enabled yet — your balance keeps accruing.</p>
                )}
              </div>

              {notice && <p className="mt-2 text-[12px] text-emerald-500">{notice}</p>}
            </div>
          )}

          {me?.visitor && (
            <p className="mt-3 text-center text-[11.5px] text-[#9a9a9a] rdark:text-white/40">Signed in as {me.visitor.username}</p>
          )}
        </>
      )}

      {/* - public leaderboard — top inviters, rendered for everyone. SEPARATE sibling block. - */}
      {board && board.length > 0 && (
        <div className="mt-5">
          <p className="mb-1.5 flex items-center gap-2 text-[12px] font-medium text-[#8d8d8d] rdark:text-white/50">
            <Ranking size={15} weight="Linear" /> Top inviters
          </p>
          <div className="overflow-hidden rounded-2xl border border-black/[0.06] rdark:border-white/[0.08]">
            {board.map(e => (
              <div
                key={e.rank}
                className={`flex items-center gap-3 px-3.5 py-2.5 text-[12.5px] ${e.is_you ? 'bg-black/[0.05] rdark:bg-white/[0.08]' : ''} ${e.rank > 1 ? 'border-t border-black/[0.05] rdark:border-white/[0.06]' : ''}`}
              >
                <span className="w-5 shrink-0 text-center font-medium text-[#9a9a9a] rdark:text-white/40">{e.rank}</span>
                <span className="min-w-0 flex-1 truncate text-[#3a3a3a] rdark:text-white/70">{e.username}{e.is_you ? ' (you)' : ''}</span>
                <span className="shrink-0 tabular-nums text-[#1b1b1b] rdark:text-white/90">{e.qualified_count}</span>
              </div>
            ))}
          </div>
        </div>
      )}

    </AuthShell>
  )

}
