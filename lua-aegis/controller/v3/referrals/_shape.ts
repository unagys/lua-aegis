import type { referral_milestone,
              referral_leaderboard_entry } from '@/models'
import type { referral_account_brief,
              referral_leaderboard_row }   from '@core/database/dal/referrals'
import { resolve_avatar_url }              from '@/lib/account_avatar'
import { __referral_milestones }           from '@/lib/referral/config'

// - pure DB-row → API-DTO mappers for the referral surface. - \\

/**
 * @description build the milestone ladder, marking each threshold reached by the referrer's qualified
 *   count.
 * @param {number} qualified_count
 * @returns {referral_milestone[]}
 */
export function shape_milestones(qualified_count: number): referral_milestone[] {

  return __referral_milestones.map(m => ({
    count       : m.count,
    credit_cents: m.credit_cents,
    reached     : qualified_count >= m.count,
  }))

}

/**
 * @description join leaderboard rows with account briefs into ranked entries, resolving each referrer's
 *   avatar and flagging the viewer's own row.
 * @param {referral_leaderboard_row[]} rows - ordered by qualified_count desc
 * @param {referral_account_brief[]} briefs
 * @param {string} viewer_id
 * @returns {referral_leaderboard_entry[]}
 */
export function shape_leaderboard_entries(
  rows    : referral_leaderboard_row[],
  briefs  : referral_account_brief[],
  viewer_id: string,
): referral_leaderboard_entry[] {

  const by_id = new Map(briefs.map(b => [b.id, b]))

  return rows.map((row, i) => {
    const b = by_id.get(row.referrer_id)
    return {
      rank           : i + 1,
      username       : b?.username ?? 'Unknown',
      avatar_url     : b
        ? resolve_avatar_url({
            account_id       : b.id,
            avatar           : b.avatar,
            discord_id       : b.discord_id,
            custom_avatar_url: b.custom_avatar_url,
          })
        : null,
      qualified_count: row.qualified_count,
      is_you         : row.referrer_id === viewer_id,
    }
  })

}
