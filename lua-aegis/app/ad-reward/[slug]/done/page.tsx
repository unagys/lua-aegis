// - server component wrapper for the /done modal flow. resolves the human-friendly slug from the - \\
// - URL into a slug_token before handing off to the client, so the visitor's API calls stay on   - \\
// - the opaque /api/v3/r/<slug_token>/* surface.                                                   - \\

import { notFound }       from 'next/navigation'
import { reward_by_slug }  from '@core/database/dal/rewards'
import RewardDoneClient     from './done.client'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {

  const { slug } = await params
  const reward   = await reward_by_slug(slug).catch(() => null)
  if (!reward) notFound()

  return <RewardDoneClient slug={slug} slug_token={reward.slug_token} />

}
