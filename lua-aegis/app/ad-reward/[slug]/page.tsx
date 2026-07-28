// - server component wrapper for the reward landing page. visitor lands here at                 - \\
// - /ad-reward/<slug> with the human-friendly slug. we resolve slug → slug_token server-side,    - \\
// - then hand both off to the client. every subsequent reward API call uses slug_token; the      - \\
// - page URL stays at the human slug so dashboard-generated share links keep working. an          - \\
// - unresolved slug renders the client in not_found mode (styled in-panel, not a bare 404).       - \\

import { reward_by_slug }  from '@core/database/dal/rewards'
import RewardLandingClient from './landing.client'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {

  const { slug } = await params
  const reward   = await reward_by_slug(slug).catch(() => null)
  if (!reward) return <RewardLandingClient slug={slug} slug_token="" not_found />

  return <RewardLandingClient slug={slug} slug_token={reward.slug_token} />

}
