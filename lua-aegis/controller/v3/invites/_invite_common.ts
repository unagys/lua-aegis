import { env, req_secret }             from '@/lib/env'
import { invite_config_get }           from '@core/database/dal/invite_configs'
import { invite_try_qualify,
         invite_reverse_attribution }  from '@core/database/dal/invite_attributions'
import type { invite_qualify_mode,
              invite_reverse_result }  from '@/models/db'

// - shared helpers for the invite-rewards controllers: the visitor-cookie secret (same key the store /  - \\
// - rewards visitor cookie uses), the user-bot token, thin Discord REST calls (create invite / assign   - \\
// - role / DM), and the qualify fulfilment that turns an RPC result into a real reward.                  - \\

export const __invite_visitor_cookie = '__aegis_rwd_dc_user'
export const __invite_state_cookie   = '__aegis_invite_oauth_state'

/**
 * @description base app url (apex host) with any trailing slash stripped.
 * @returns {string}
 */
export function invite_base_url(): string {

  return env.app_url.replace(/\/+$/, '')

}

/**
 * @description the HMAC secret backing the visitor cookie + OAuth state. shares JWT_REWARDS_SECRET with
 *   the rewards/store visitor cookie so read_visitor_discord() can verify what we mint; falls back to
 *   JWT_SECRET like the rest of the app.
 * @returns {Uint8Array}
 */
export function invite_jwt_secret(): Uint8Array {

  const __val = process.env.JWT_REWARDS_SECRET
  if (__val && __val.length >= 32) return new TextEncoder().encode(__val)
  return new TextEncoder().encode(req_secret('JWT_SECRET', 'dev-secret-change-me'))

}

/**
 * @description the Discord bot token used for server-side invite creation + role grants. prefers the
 *   dedicated user-bot token, falls back to the primary bot token.
 * @returns {string}
 */
export function invite_bot_token(): string {

  return process.env.DISCORD_USER_BOT_TOKEN ?? process.env.DISCORD_BOT_TOKEN ?? ''

}

/**
 * @description create a unique, non-expiring personal invite on a channel via the bot token. returns the
 *   invite code, or null when the bot lacks Create Invite / the channel is invalid.
 * @param {string} channel_id
 * @returns {Promise<string | null>}
 */
export async function invite_discord_create(channel_id: string): Promise<string | null> {

  const token = invite_bot_token()
  if (!token || !channel_id) return null

  try {
    const res = await fetch(`https://discord.com/api/v10/channels/${channel_id}/invites`, {
      method : 'POST',
      headers: { authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
      body   : JSON.stringify({ max_age: 0, max_uses: 0, unique: true }),
    })
    if (!res.ok) return null
    const body = await res.json() as { code?: string }
    return body.code ?? null
  } catch {
    return null
  }

}

/**
 * @description grant a role to a guild member via the bot token. best-effort; returns whether it stuck.
 * @param {string} guild_id
 * @param {string} user_id
 * @param {string} role_id
 * @returns {Promise<boolean>}
 */
export async function invite_discord_assign_role(guild_id: string, user_id: string, role_id: string): Promise<boolean> {

  const token = invite_bot_token()
  if (!token || !guild_id || !user_id || !role_id) return false

  try {
    const res = await fetch(`https://discord.com/api/v10/guilds/${guild_id}/members/${user_id}/roles/${role_id}`, {
      method : 'PUT',
      headers: { authorization: `Bot ${token}`, 'X-Audit-Log-Reason': 'invite reward' },
    })
    return res.ok
  } catch {
    return false
  }

}

/**
 * @description DM a user via the bot token — open a DM channel then post one plain message. best-effort.
 * @param {string} user_id
 * @param {string} content
 * @returns {Promise<void>}
 */
export async function invite_discord_dm(user_id: string, content: string): Promise<void> {

  const token = invite_bot_token()
  if (!token || !user_id) return

  try {
    const ch = await fetch('https://discord.com/api/v10/users/@me/channels', {
      method : 'POST',
      headers: { authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
      body   : JSON.stringify({ recipient_id: user_id }),
    })
    if (!ch.ok) return
    const { id } = await ch.json() as { id?: string }
    if (!id) return
    await fetch(`https://discord.com/api/v10/channels/${id}/messages`, {
      method : 'POST',
      headers: { authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
      body   : JSON.stringify({ content }),
    })
  } catch {
    // - DM closed / blocked — non-fatal. - \\
  }

}

// - map a config's qualify_mode to the single trigger event that pays out. redeem_exec pays on exec. - \\
function __trigger_for(mode: invite_qualify_mode): 'join' | 'redeem' | 'exec' {

  if (mode === 'join')        return 'join'
  if (mode === 'redeem_exec') return 'exec'
  return 'redeem'

}

/**
 * @description qualify an invited account for the owner-configured reward IF the given trigger is the
 *   mode's payout event. runs the atomic RPC (idempotent), then fulfils the non-whitelist reward types
 *   (role / DM) the RPC signalled. whitelist_days is applied entirely inside the RPC. safe to call from
 *   any trigger — a mismatched mode / already-qualified row is a no-op.
 * @param {string} project_id
 * @param {string} invitee_discord_id
 * @param {'join' | 'redeem' | 'exec'} trigger
 * @returns {Promise<void>}
 */
export async function qualify_invite(
  project_id        : string,
  invitee_discord_id: string,
  trigger           : 'join' | 'redeem' | 'exec',
  identity         ?: { ip_prefix_hash?: string | null; visitor_hash?: string | null },
): Promise<void> {

  const cfg = await invite_config_get(project_id).catch(() => null)
  if (!cfg || !cfg.enabled) return
  if (__trigger_for(cfg.qualify_mode) !== trigger) return

  // - a failure here means a real invite went unpaid. it used to vanish because the whole call was  - \\
  // - fire-and-forget; log loudly so the owner can re-run it instead of hearing about it from the   - \\
  // - inviter. console.error survives the prod console strip.                                        - \\
  const result = await invite_try_qualify(
    project_id,
    invitee_discord_id,
    identity?.ip_prefix_hash ?? null,
    identity?.visitor_hash   ?? null,
  ).catch(e => {
    console.error(`[ - INVITE - ] qualify FAILED project=${project_id} invitee=${invitee_discord_id} trigger=${trigger}`, (e as Error).message)
    return null
  })
  if (!result || !result.qualified) return

  const inviter = result.inviter_discord_id ?? ''
  const guild   = result.guild_id ?? ''

  // - a capped qualify pays nothing, so nothing is fulfilled and nothing is announced. log it: a  - \\
  // - sustained stream of cluster / velocity caps is the owner's first sign of a farm.            - \\
  if (result.cluster_capped || result.velocity_capped) {
    console.error(`[ - INVITE - ] qualify CAPPED project=${project_id} inviter=${inviter} kind=${result.cluster_capped ? 'cluster' : 'velocity'}`)
    return
  }

  if (result.needs_role && result.reward_role_id && guild && inviter) {
    await invite_discord_assign_role(guild, inviter, result.reward_role_id).catch(() => false)
  }

  // - skip the DM when nothing was actually paid (over the count cap, or the owner budget is exhausted). - \\
  if (inviter && !result.capped && !result.budget_exhausted && (result.reward_amount ?? 0) > 0) {
    const earned = result.reward_type === 'whitelist_days'
      ? `+${result.reward_amount ?? 0} whitelist day(s)`
      : result.reward_type === 'discord_role'
        ? 'a reward role'
        : result.reward_type === 'points'
          ? `+${result.reward_amount ?? 0} points (balance ${result.wallet_balance ?? 0})`
          : result.reward_type === 'cash'
            ? `+${result.reward_amount ?? 0} toward your payout`
            : 'a reward'
    void invite_discord_dm(inviter, `Your invite just qualified — you earned ${earned}. Thanks for growing the community!`)
  }

}

/**
 * @description reverse a qualified invite and claw the reward back. used when the invited account
 *   leaves the guild, is banned, or has its key revoked inside the maturation window. idempotent, so
 *   a duplicate Discord event costs nothing.
 * @param {string} project_id
 * @param {string} invitee_discord_id
 * @param {string} reason              short audit string ('left_guild', 'banned', 'manual', …)
 * @returns {Promise<invite_reverse_result | null>} null when persistence failed
 */
export async function reverse_invite(
  project_id        : string,
  invitee_discord_id: string,
  reason            : string,
): Promise<invite_reverse_result | null> {

  const result = await invite_reverse_attribution(project_id, invitee_discord_id, reason).catch(e => {
    console.error(`[ - INVITE - ] reverse FAILED project=${project_id} invitee=${invitee_discord_id}`, (e as Error).message)
    return null
  })
  if (!result?.reversed) return result

  console.log(`[ - INVITE - ] reversed invitee=${invitee_discord_id} reason=${reason} clawed_back=${result.clawed_back ?? 0} deficit=${result.deficit ?? 0}`)
  return result

}
