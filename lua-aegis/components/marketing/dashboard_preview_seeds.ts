// - sample payloads for the marketing hero preview, shaped EXACTLY like the real API responses so   - \\
// - the actual dashboard pages (Users / Rewards) render their true UI off them. built at runtime     - \\
// - (client-only preview) so timestamps read as "now". discord ids are blanked on purpose → the      - \\
// - Users page's avatar sweep skips them (no network from the inert preview).                        - \\
import type { proj_users_item, proj_user_entry } from '@/models'
import type { rewards_response, reward_item_api, reward_checkpoint, reward_settings, reward_chart_day } from '@/models'
import { public_asset_url }                      from '@/lib/public_asset_url'

const __min_s = 60
const __hr_s  = 3_600
const __day_s = 86_400

// !!! USERS PAGE PAYLOAD !!! \\

// - real key format: 32-char mixed-case [A-Za-z], matches generate_script_key / __key_alphabet. - \\
const __key_alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
function __gen_key(): string {
  let s = ''
  for (let i = 0; i < 32; i++) s += __key_alphabet[Math.floor(Math.random() * __key_alphabet.length)]
  return s
}

// - random discord-snowflake-style id (18 digits). - \\
function __gen_discord_id(): string {
  let s = String(1 + Math.floor(Math.random() * 9))
  for (let i = 0; i < 17; i++) s += Math.floor(Math.random() * 10)
  return s
}

// - profile pictures shipped in /public/assets/marketing/pfp, cycled across rows. - \\
const __pfps = [
  public_asset_url('/assets/marketing/pfp/1.example.jpeg'),
  public_asset_url('/assets/marketing/pfp/2.example.jpeg'),
  public_asset_url('/assets/marketing/pfp/3.example.jpeg'),
  public_asset_url('/assets/marketing/pfp/4.example.jpg'),
]

interface preview_user_opts {
  name       : string
  avatar_idx : number
  status     : 'no_hwid' | 'assigned' | 'expired' | 'banned'
  banned     : boolean
  resets     : number
  exec       : number
  seen_ago_s : number
  executor   : string
  place      : string
  expire_in_d: number | null
}

/**
 * @description build one fully-typed raw user row (proj_user_entry) for the preview. each row gets a
 *   real-format 32-char key, a random discord id, and a pfp from /assets/marketing/pfp.
 * @param {preview_user_opts} o - row knobs
 * @param {number} now_s - current unix seconds (anchors last_seen / expiry)
 * @returns {proj_user_entry}
 */
function __mk_user(o: preview_user_opts, now_s: number): proj_user_entry {

  return {
    user_uuid           : `pv-${o.avatar_idx}-${Math.floor(Math.random() * 1e6)}`,
    user_discord_id     : __gen_discord_id(),
    user_dc_username    : o.name,
    user_dc_av          : __pfps[o.avatar_idx % __pfps.length],
    user_via_reward     : false,
    user_key            : __gen_key(),
    user_whitelisted_at : now_s - 9 * __day_s,
    last_reset          : o.resets > 0 ? now_s - 2 * __day_s : null,
    total_resets        : o.resets,
    status              : o.status,
    key_expire          : o.expire_in_d != null ? now_s + o.expire_in_d * __day_s : null,
    frozen_remaining_s  : null,
    total_exec          : o.exec,
    whitelist_note      : '',
    banned              : o.banned,
    ban_reason          : o.banned ? 'Key sharing' : null,
    ban_expire          : null,
    last_seen_at        : now_s - o.seen_ago_s,
    last_executor       : o.executor,
    last_place_id       : null,
    last_place_name     : o.place,
    total_roblox_accounts: 1,
    instance            : [],
    accounts            : [],
  }

}

/**
 * @description build the Users page payload ({ proj: proj_users_item[] }) with two projects of users.
 *   uuids match PREVIEW_PROJECTS so the project tabs line up with the rest of the preview.
 * @returns {{ proj: proj_users_item[] }}
 */
export function build_preview_users(): { proj: proj_users_item[] } {

  const now_s = Math.floor(Date.now() / 1000)

  const __hub: preview_user_opts[] = [
    { name: 'ShadowByte', avatar_idx: 0, status: 'assigned', banned: false, resets: 0, exec: 1840, seen_ago_s: 2 * __min_s,  executor: 'Wave',     place: 'Blox Fruits', expire_in_d: 24 },
    { name: 'novaaa',     avatar_idx: 1, status: 'assigned', banned: false, resets: 0, exec: 1320, seen_ago_s: 6 * __min_s,  executor: 'Solara',   place: 'Brookhaven',  expire_in_d: 12 },
    { name: 'kazuki',     avatar_idx: 2, status: 'assigned', banned: false, resets: 0, exec: 612,  seen_ago_s: 18 * __min_s, executor: 'Velocity', place: 'Pet Sim 99',  expire_in_d: 8  },
    { name: 'voxel',      avatar_idx: 3, status: 'no_hwid',  banned: false, resets: 2, exec: 980,  seen_ago_s: __hr_s,       executor: 'Codex',    place: 'Grow a Garden', expire_in_d: 40 },
    { name: 'ardntz',     avatar_idx: 1, status: 'banned',   banned: true,  resets: 1, exec: 210,  seen_ago_s: 3 * __hr_s,   executor: 'Wave',     place: 'Brookhaven',  expire_in_d: null },
  ]

  const __premium: preview_user_opts[] = [
    { name: 'mochi',  avatar_idx: 2, status: 'assigned', banned: false, resets: 0, exec: 740, seen_ago_s: 9 * __min_s,  executor: 'Potassium', place: 'Pet Sim 99',  expire_in_d: 60 },
    { name: 'synq',   avatar_idx: 3, status: 'assigned', banned: false, resets: 0, exec: 512, seen_ago_s: 40 * __min_s, executor: 'Delta',     place: 'Fish It',     expire_in_d: 60 },
    { name: 'lumen',  avatar_idx: 0, status: 'no_hwid',  banned: false, resets: 1, exec: 388, seen_ago_s: 2 * __hr_s,   executor: 'Codex',     place: 'Sailor Piece', expire_in_d: 18 },
  ]

  return {
    proj: [
      { uuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', proj_name: 'Aegis Hub',     proj_desc: 'Flagship multi-game hub', total: 18420, prod_usrs: __hub.map(u => __mk_user(u, now_s))     },
      { uuid: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', proj_name: 'Premium Suite', proj_desc: 'Subscriber-only scripts', total: 6240,  prod_usrs: __premium.map(u => __mk_user(u, now_s)) },
    ],
  }

}

// !!! REWARDS PAGE PAYLOAD !!! \\

// - sane defaults for a reward's policy block; the page reads these into the edit modal (closed in - \\
// -  the preview) and a few inline labels.                                                          - \\
const __rw_settings: reward_settings = {
  reward_duration       : 24,
  allow_extend          : true,
  max_keys              : 3,
  max_hours             : 72,
  allow_forget          : false,
  block_vpn             : true,
  block_incognito       : true,
  block_adblock         : true,
  require_dc_oauth2     : true,
  require_discord_server: true,
  require_server_tag    : false,
  discord_server_id     : null,
  discord_server_invite : null,
  fingerprinting        : true,
  blocked_browsers      : [],
  blocked_countries     : [],
  cooldown              : 3_600,
}

/**
 * @description build one reward checkpoint with believable provider + stats.
 * @param {string} id - stable uuid suffix
 * @param {reward_checkpoint['provider']} provider - ad provider
 * @param {number} completed - completed count
 * @param {number} canceled - canceled count
 * @param {number} avg - avg completion seconds
 * @returns {reward_checkpoint}
 */
function __mk_checkpoint(id: string, provider: reward_checkpoint['provider'], completed: number, canceled: number, avg: number): reward_checkpoint {

  return {
    uuid        : `cp-${id}`,
    name        : provider,
    finish_token: `ft_${id}`,
    url         : `https://luaegis.net/c/${id}`,
    provider,
    settings    : { token: `tok_${id}`, anti_bypass: true, flags: {} },
    stats       : { completed, canceled, avg_time: avg },
  }

}

/**
 * @description build the Rewards (/rewards) page payload (rewards_response) with two ad-reward links,
 *   their checkpoints, and a full analytics block (activity chart, regions, device/vpn/browser pies).
 * @returns {rewards_response}
 */
export function build_preview_rewards(): rewards_response {

  const now_s    = Math.floor(Date.now() / 1000)
  const today0_s = Math.floor(now_s / __day_s) * __day_s
  const __fmt    = new Intl.DateTimeFormat('en', { month: 'short', day: '2-digit' })

  // - 14-day completed-vs-canceled activity for the bar chart - \\
  const chart_activity: reward_chart_day[] = []
  for (let i = 0; i < 14; i++) {
    const day_s    = today0_s - (13 - i) * __day_s
    const finished = Math.round(980 + 260 * Math.sin(i * 0.6) + 120 * Math.sin(i * 0.27))
    const canceled = Math.round(190 + 70  * Math.sin(i * 0.5 + 1))
    chart_activity.push({ date: __fmt.format(new Date(day_s * 1000)), finished: Math.max(0, finished), canceled: Math.max(0, canceled) })
  }

  const rewards: reward_item_api[] = [
    {
      uuid          : 'rw-bloxfruits',
      name          : 'Blox Fruits Key',
      link          : 'luaegis.net/r/blox-fruits',
      active        : true,
      start_token   : 'st_blox',
      settings      : __rw_settings,
      target_project: { uuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Aegis Hub' },
      checkpoints   : [
        __mk_checkpoint('blox1', 'Linkvertise', 8420, 1240, 252),
        __mk_checkpoint('blox2', 'Lootlabs',    6110, 980,  301),
      ],
    },
    {
      uuid          : 'rw-premium',
      name          : 'Premium Suite Key',
      link          : 'luaegis.net/r/premium',
      active        : true,
      start_token   : 'st_prem',
      settings      : __rw_settings,
      target_project: { uuid: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: 'Premium Suite' },
      checkpoints   : [
        __mk_checkpoint('prem1', 'Work.ink', 4110, 720, 224),
      ],
    },
  ]

  return {
    account: {
      uuid            : 'preview',
      email           : 'preview@luaegis.net',
      reg_discord_id  : '1118453649727823974',
      plan            : 'max',
      reg_date_unix   : 0,
      expiry_date_unix: 0,
      server_region   : 'auto',
      account_id      : 'preview',
      postback_token  : 'pv_postback_token',
    },
    projects: [
      { uuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Aegis Hub',     desc: 'Flagship multi-game hub' },
      { uuid: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: 'Premium Suite', desc: 'Subscriber-only scripts' },
    ],
    rewards,
    analytics: {
      registered_visitor: 23_910,
      total_completed   : 18_640,
      canceled          : 4_120,
      blacklisted       : 312,
      chart_activity,
      top_region        : [
        { region: 'US', count: 6820 }, { region: 'ID', count: 5230 }, { region: 'BR', count: 3940 },
        { region: 'PH', count: 2610 }, { region: 'GB', count: 1830 }, { region: 'DE', count: 1210 },
      ],
      tab_type   : [{ name: 'Desktop', value: 12840 }, { name: 'Mobile', value: 11070 }],
      vpn_status : [{ name: 'Clean', value: 21420 }, { name: 'VPN / Proxy', value: 2490 }],
      top_browser: [
        { name: 'Chrome', value: 13820 }, { name: 'Safari', value: 4920 },
        { name: 'Edge', value: 2810 }, { name: 'Firefox', value: 1360 },
      ],
    },
  }

}
