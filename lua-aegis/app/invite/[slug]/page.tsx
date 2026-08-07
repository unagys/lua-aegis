// - server wrapper for the end-user invite page. the visitor lands at /invite/<slug> with the human      - \\
// - slug; we resolve it server-side to the opaque slug_token + public reward terms, then hand both to    - \\
// - the client. every subsequent invites API call uses slug_token; the URL stays at the human slug so    - \\
// - shared links keep working. an unknown / disabled slug renders the client in not_found mode (styled    - \\
// - in-panel), never a bare 404.                                                                          - \\

import { invite_config_by_slug } from '@core/database/dal/invite_configs'
import { get_supabase }          from '@core/database/supabase'
import InviteClient              from './invite.client'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
export const unstable_instant = false

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {

  const { slug } = await params
  const cfg      = await invite_config_by_slug(slug).catch(() => null)
  if (!cfg || !cfg.enabled) return <InviteClient slug={slug} slug_token="" not_found />

  const { data } = await get_supabase().from('projects').select('name').eq('id', cfg.project_id).maybeSingle()
  const project_name = (data as { name?: string } | null)?.name ?? null

  const config = {
    slug         : cfg.slug,
    slug_token   : cfg.slug_token,
    project_name : project_name,
    qualify_mode : cfg.qualify_mode,
    reward_type  : cfg.reward_type,
    reward_amount: cfg.reward_amount,
    per_inviter_cap             : cfg.per_inviter_cap,
    min_invitee_account_age_days: cfg.min_invitee_account_age_days,
    milestones   : cfg.milestones,
    rules_text   : cfg.rules_text,
    reward_currency     : cfg.reward_currency,
    cash_currency_code  : cfg.cash_currency_code,
    rate_per_invite     : cfg.rate_per_invite,
    redeem_reward_type  : cfg.redeem_reward_type,
    points_per_unit     : cfg.points_per_unit,
    payout_enabled      : cfg.payout_enabled,
    min_payout_threshold: cfg.min_payout_threshold,
    maturation_days     : cfg.maturation_days,
    budget_exhausted    : cfg.budget_cap > 0 && cfg.budget_spent >= cfg.budget_cap,
  }

  return <InviteClient slug={slug} slug_token={cfg.slug_token} config={config} />

}
