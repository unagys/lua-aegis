// - DEV-ONLY fixture for the script analytics view, so the populated state can be reviewed before real - \\
// - telemetry exists. mirrors the spirit of components/marketing/preview_seed: feed the REAL view with  - \\
// - mock data instead of building a second UI. reachable only via `?demo=1` and only outside            - \\
// - production (see the guard at the call site) — it never touches Redis or Postgres.                    - \\

import type { script_analytics_response } from '@/models'

// - shaped like a mid-size script a week after a release: a bad build mid-window spikes device-mismatch - \\
// - rejections, and the current loader build reports both FPS windows. tuples are                        - \\
// - [success, hwid_mismatch, key_expired, key_invalid] per day, oldest first.                             - \\
const __daily: [number, number, number, number][] = [
  [1840,  48, 61, 18],
  [2130,  55, 58, 21],
  [1975,  62, 64, 19],
  [2410, 178, 66, 25],
  [2260, 131, 59, 22],
  [2585,  88, 63, 24],
  [1420,  42, 60, 20],
]

const __series: { code: string; label: string }[] = [
  { code: 'hwid_mismatch', label: 'Device mismatch' },
  { code: 'key_expired',   label: 'Key expired' },
  { code: 'key_invalid',   label: 'Key not recognised' },
]

/**
 * @description a unix-seconds stamp `seconds` in the past, so the demo rows always read as recent.
 * @param {number} seconds
 * @returns {number}
 */
function __ago(seconds: number): number {

  return Math.floor(Date.now() / 1000) - seconds

}

/**
 * @description build the demo payload, dated so the trend always ends today in WIB terms.
 * @param {number} range_days - 7 or 30; the trend is zero-padded to fill the window.
 * @returns {script_analytics_response}
 */
export function demo_script_analytics(range_days: number): script_analytics_response {

  const __wib_day = (offset: number): string =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' })
      .format(new Date(Date.now() - offset * 24 * 60 * 60 * 1000))

  const __points = Array.from({ length: range_days }, (_, i) => {
    const __offset = range_days - 1 - i
    const __hit    = __daily[__daily.length - 1 - __offset]
    const __row    = __hit ?? [1200 + ((i * 137) % 900), 40 + ((i * 17) % 60), 55 + ((i * 7) % 20), 15 + ((i * 5) % 12)] as [number, number, number, number]
    return {
      date    : __wib_day(__offset),
      success : __row[0],
      failures: {
        hwid_mismatch: __row[1],
        key_expired  : __row[2],
        key_invalid  : __row[3],
      },
    }
  })

  const __executions = __points.reduce((sum, point) => sum + point.success, 0)
  const __ok         = 14620
  const __fail       = 1583

  return {
    range_days,
    totals: {
      executions_today  : __points[__points.length - 1].success,
      executions_range  : __executions,
      active_sessions   : 214,
      unique_users_range: 3892,
      ok_range          : __ok,
      fail_range        : __fail,
      success_rate_pct  : Math.round((__ok / (__ok + __fail)) * 1000) / 10,
    },
    daily      : __points,
    fail_series: __series,
    fail_codes: [
      { code: 'hwid_mismatch',   label: 'Device mismatch',      hint: 'The key is bound to another device. Allow a HWID reset or enable cloned keys.', count: 604, share_pct: 38.2 },
      { code: 'key_expired',     label: 'Key expired',          hint: 'Extend the key or sell a renewal; the user cannot run until then.',             count: 431, share_pct: 27.2 },
      { code: 'outdated_loader', label: 'Outdated loader',      hint: 'The user still runs an old loader file. Send them a fresh download link.',      count: 268, share_pct: 16.9 },
      { code: 'key_invalid',     label: 'Key not recognised',   hint: 'The key was deleted, never existed, or the user typed it wrong.',               count: 149, share_pct:  9.4 },
      { code: 'rate_limit_key',  label: 'Key rate limited',     hint: 'One key hammered the auth endpoint. Often a retry loop or a shared key.',        count:  86, share_pct:  5.4 },
      { code: 'anti_tamper',     label: 'Debugger detected',    hint: 'The loader found a dev console or hook. The device was banned.',                count:  45, share_pct:  2.9 },
    ],
    perf: {
      samples      : 1274,
      script_s     : { p50: 1.18,  p95: 3.02 },
      fps_before   : { avg: 58.7, min: 41.2 },
      fps_after    : { avg: 52.3, min: 28.6 },
      fps_delta_pct: -10.9,
      by_executor  : [
        { executor: 'wave',    samples: 486, script_p50: 1.04, fps_before_avg: 59.4, fps_after_avg: 54.1 },
        { executor: 'solara',  samples: 331, script_p50: 1.21, fps_before_avg: 58.2, fps_after_avg: 51.8 },
        { executor: 'swift',   samples: 218, script_p50: 1.33, fps_before_avg: 57.6, fps_after_avg: 50.4 },
        { executor: 'delta',   samples: 152, script_p50: 1.62, fps_before_avg: 55.1, fps_after_avg: 46.9 },
        { executor: 'cryptic', samples:  87, script_p50: 1.94, fps_before_avg: 52.3, fps_after_avg: 43.2 },
      ],
    },
    executors: [
      { name: 'wave',    count: 6120 },
      { name: 'solara',  count: 4285 },
      { name: 'swift',   count: 2740 },
      { name: 'delta',   count: 1866 },
      { name: 'cryptic', count: 1192 },
    ],
    accounts: {
      live_instances: 5,
      truncated     : false,
      rows          : [
        { session_id: 's-1', user_id: 'a1', discord_id: '713377329623072822', discord_username: 'ravenwolf',  discord_avatar: null, roblox_uid: '1489302771', roblox_username: 'RavenWolfRBX', roblox_display: 'Raven',  roblox_avatar: null, executor: 'wave',   started_at: __ago(240) },
        { session_id: 's-2', user_id: 'a1', discord_id: '713377329623072822', discord_username: 'ravenwolf',  discord_avatar: null, roblox_uid: '2204518830', roblox_username: 'RavenAlt',     roblox_display: 'Raven (alt)',      roblox_avatar: null, executor: 'wave',   started_at: __ago(900) },
        { session_id: 's-3', user_id: 'a2', discord_id: '918233440112233445', discord_username: 'kanzaki',    discord_avatar: null, roblox_uid: '3391044120', roblox_username: 'KanzakiPlays', roblox_display: 'Kanzaki',  roblox_avatar: null, executor: 'solara', started_at: __ago(3300) },
        { session_id: 's-4', user_id: 'a3', discord_id: '552019887766554433', discord_username: 'noelle_dev', discord_avatar: null, roblox_uid: '1120394857', roblox_username: 'NoelleDev',    roblox_display: null,     roblox_avatar: null, executor: 'swift',  started_at: __ago(7400) },
        { session_id: 's-5', user_id: 'a4', discord_id: null,                 discord_username: null,        discord_avatar: null, roblox_uid: '2298374610', roblox_username: 'GuestRunner',  roblox_display: 'Guest',   roblox_avatar: null, executor: 'delta',  started_at: __ago(45) },
      ],
    },
    kicks: {
      // - error_code = real Roblox client error codes (267 = kicked by the experience, 268 = unexpected - \\
      // - client behavior, 277 = lost connection), NOT HTTP status codes.                                - \\
      truncated: true,
      rows     : [
        { place_id:  606849621, place_name: 'Jailbreak',      place_icon: 'https://tr.rbxcdn.com/180DAY-468c4a0429ba9a5d0eb990a79a86b003/150/150/Image/Png/noFilter', message: 'AFK for too long — rejoin to keep playing', error_code: '267', kicked_by: 'server', total: 312 },
        { place_id:  292439477, place_name: 'Phantom Forces', place_icon: 'https://tr.rbxcdn.com/180DAY-717f6839a37d00ddc8bcc9863e7ae6da/150/150/Image/Png/noFilter', message: 'You were kicked for exploiting',            error_code: '268', kicked_by: 'server', total: 184 },
        { place_id: 4872321990, place_name: 'Blox Fruits',    place_icon: 'https://tr.rbxcdn.com/180DAY-6e80dbb6fd04814eb885148278f0f1c8/150/150/Image/Png/noFilter', message: 'Server is restarting — please rejoin',       error_code: '277', kicked_by: 'server', total: 141 },
        { place_id:  286090429, place_name: 'Arsenal',        place_icon: 'https://tr.rbxcdn.com/180DAY-29023c3f115f5eac513c836ef674fd42/150/150/Image/Png/noFilter', message: 'Team killing is not allowed',                error_code: '267', kicked_by: 'client', total:  97 },
        { place_id: 1962086868, place_name: 'Tower of Hell',  place_icon: 'https://tr.rbxcdn.com/180DAY-9704151d9c8a70e7ebe0ced8cb2b95c1/150/150/Image/Png/noFilter', message: 'This is a private server',                   error_code: null,  kicked_by: 'client', total:  63 },
      ],
    },
  }

}
