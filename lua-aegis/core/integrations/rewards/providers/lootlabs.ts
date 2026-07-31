import type { provider_adapter,
              selftest_result,
              verify_result }        from '@core/integrations/rewards/types'
import { verdict }                   from '@core/integrations/rewards/types'
import * as reward_postbacks         from '@core/database/dal/reward_postbacks'
import { probe_provider_host }       from '@core/integrations/rewards/providers/_trust_redirect'

// - Lootlabs adapter. POSTBACK-ONLY since v1.1 — the "basic" Redirect-API `&data=` blob       - \\
// - check was removed per /learned/todo/00-rewards-production-readiness.md P2.10 (trivially    - \\
// - forgeable, no real security). The only verification path is the Lootlabs Postback API:     - \\
// - owner pastes /ads/postback/<owner_token> into Lootlabs → Advanced → Postback URL once,      - \\
// - Lootlabs fires it server-to-server per click, our verify_completion polls reward_postbacks   - \\
// - for the matching row.                                                                         - \\
// -                                                                                                - \\
// - The controller (handle_callback_opaque) gates the adapter call on:                              - \\
// -   cp.anti_bypass || provider_flags.lootlabs_advanced                                              - \\
// - so the owner can still disable verification entirely with both off — falls through to              - \\
// - "trust the redirect" (no-op verify). The modal exposes only the Advanced toggle for Lootlabs.       - \\
// -                                                                                                      - \\
// - RACE: visitor return-redirect can land BEFORE Lootlabs's S2S postback. mitigated by polling           - \\
// - up to 20s — first iteration hits the common case; subsequent iterations cover the race where          - \\
// - the redirect won by a few hundred ms.                                                                  - \\

const __postback_ttl_ms      = 10 * 60 * 1000
const __postback_wait_ms     = 20000
const __postback_poll_step_ms = 500

const __url_encryptor_endpoint = 'https://creators.lootlabs.gg/api/public/url_encryptor'

interface lootlabs_config {
  expected_ip_hash? : string | null
}

/**
 * @description encrypt a destination URL for a Lootlabs link so visitor completion automatically
 *   redirects to OUR callback (not the dashboard's preset destination). called server-side once
 *   per checkpoint at save time; result is cached in `provider_flags.lootlabs_data`. the encrypted
 *   blob is bound to the owner's api_token and stays valid until the token rotates.
 * @param {string} api_token        owner's Lootlabs API token (64-char hex)
 * @param {string} destination_url  the URL Lootlabs should redirect the visitor to (our /ads/callback/...)
 * @returns {Promise<string | null>} URL-encoded encrypted token to append as `&data=<token>`, or null on failure
 */
export async function encrypt_destination(
  api_token      : string,
  destination_url: string,
): Promise<string | null> {

  try {
    const res = await fetch(__url_encryptor_endpoint, {
      method : 'POST',
      headers: {
        'Authorization': `Bearer ${api_token}`,
        'Content-Type' : 'application/json',
      },
      body   : JSON.stringify({ destination_url, api_token }),
      signal : AbortSignal.timeout(5000),
    })
    if (!res.ok) {
      console.log(`[ - REWARDS - ] lootlabs: encrypt_destination http_${res.status}`)
      return null
    }
    const body = await res.json() as { type?: string; message?: string }
    if (body.type !== 'created' || typeof body.message !== 'string') {
      console.log(`[ - REWARDS - ] lootlabs: encrypt_destination unexpected response shape`, JSON.stringify(body).slice(0, 200))
      return null
    }
    console.log(`[ - REWARDS - ] lootlabs: encrypted destination ok (token_len=${body.message.length})`)
    return body.message
  } catch (e) {
    console.log(`[ - REWARDS - ] lootlabs: encrypt_destination failed`, (e as Error).message)
    return null
  }

}

async function verify_via_postback(click_token: string, cfg: lootlabs_config): Promise<verify_result> {

  const deadline_ms = Date.now() + __postback_wait_ms

  while (true) {

    const row = await reward_postbacks.postback_find_unconsumed(click_token, 'Lootlabs')
      .catch(() => null)

    if (row) {

      const age_ms = Date.now() - new Date(row.created_at).getTime()
      if (age_ms > __postback_ttl_ms) {
        console.log(`[ - REWARDS - ] lootlabs: postback expired (age_ms=${age_ms}, click_token=${click_token})`)
        return verdict('rejected', 'postback_expired')
      }

      // - IP cross-check: hash-to-hash compare against the click row's ip_hash. - \\
      if (cfg.expected_ip_hash && row.ip_hash && row.ip_hash !== cfg.expected_ip_hash) {
        console.log(`[ - REWARDS - ] lootlabs: ip mismatch (click_token=${click_token})`)
        return verdict('rejected', 'ip_mismatch')
      }

      // - consume ATOMICALLY and fail-closed: only the caller that flips consumed_at null→now may  - \\
      // - claim this postback. losing the CAS race (or a DB error) must NOT grant — the genuine      - \\
      // - winner already consumed it, and a failed update leaves the row for a clean retry.          - \\
      const won = await reward_postbacks.postback_consume(row.id).catch(e => {
        console.log(`[ - REWARDS - ] lootlabs: postback_consume failed for id=${row.id}`, (e as Error).message)
        return false
      })
      if (!won) {
        console.log(`[ - REWARDS - ] lootlabs: postback consume lost/failed (id=${row.id}) — not granting`)
        return verdict('rejected', 'postback_consume_lost')
      }
      return verdict('verified')

    }

    if (Date.now() + __postback_poll_step_ms > deadline_ms) {
      console.log(`[ - REWARDS - ] lootlabs: postback did not arrive within ${__postback_wait_ms}ms (click_token=${click_token})`)
      // - the postback never landed. the usual cause is an owner who has not pasted the postback URL - \\
      // - into Lootlabs — an infrastructure gap, not a visitor bypass. still fail-closed, but report - \\
      // - it as unavailable so the visitor sees a retry message and the owner sees the real problem. - \\
      return verdict('unavailable', 'postback_timeout')
    }
    await new Promise(res => setTimeout(res, __postback_poll_step_ms))

  }

}

export const lootlabs: provider_adapter = {

  id: 'lootlabs',

  build_redirect_url(cp, click_token /*, config */) {

    // - &puid=<click_token>: Lootlabs echoes this back as click_id on the postback.            - \\
    // - &data=<encrypted>:   pre-computed URL-Encryptor token (provider_flags.lootlabs_data).  - \\
    //   when present, forces Lootlabs to redirect visitors to OUR /ads/callback after they      - \\
    //   complete ads (instead of whatever destination the owner set in the Lootlabs dashboard). - \\
    //   encryption happens at checkpoint save time — see v3.rewards_crud.controller.ts.         - \\
    //                                                                                            - \\
    // - Build the URL by string concat — NOT URLSearchParams. Lootlabs returns the encrypted    - \\
    //   token ALREADY URL-encoded (e.g. `oUxJ2u2ePCkLdIsE80YCcg%3D%3D` — `%3D` is the base64    - \\
    //   `=` padding pre-encoded). URLSearchParams would double-encode it (`%3D` → `%253D`),     - \\
    //   leaving Lootlabs unable to decrypt → silent fallback to dashboard destination. We       - \\
    //   preserve the already-encoded form as-is.                                                 - \\
    const data_token = (cp.provider_flags as { lootlabs_data?: unknown } | null)?.lootlabs_data
    const parts: string[] = [`puid=${encodeURIComponent(click_token)}`]
    if (typeof data_token === 'string' && data_token.length > 0) {
      parts.push(`data=${data_token}`)
    } else {
      // - console.error, not console.log: the prod build strips console.log, and this is exactly the - \\
      // - condition an operator needs to see. without the encrypted destination the visitor lands on  - \\
      // - whatever the lootlabs dashboard has configured, which may not be our callback at all — the  - \\
      // - flow then stalls with no error anywhere. not fatal, because an owner who pointed the         - \\
      // - dashboard destination at our callback by hand has a valid setup.                            - \\
      console.error(`[ - REWARDS - ] lootlabs: NO encrypted destination for this checkpoint — visitors follow the Lootlabs dashboard destination instead of our callback. paste an api token so it can be generated, or set the dashboard destination to the callback url by hand`)
    }
    const sep = cp.url.includes('?') ? '&' : '?'
    return `${cp.url}${sep}${parts.join('&')}`

  },

  async verify_completion(click_token, _returned_hash, config): Promise<verify_result> {

    if (!click_token) return verdict('rejected', 'missing_click_token')
    return verify_via_postback(click_token, config as lootlabs_config)

  },

  async selftest(cp, config): Promise<selftest_result> {

    const cfg    = config as { api_token?: string }
    const token  = (cfg.api_token ?? '').trim()
    const checks: selftest_result['checks'] = []
    const flags  = (cp.provider_flags ?? {}) as { lootlabs_advanced?: boolean; lootlabs_data?: unknown }

    checks.push(probe_provider_host(cp.provider, cp.url ?? ''))

    checks.push(
      flags.lootlabs_advanced === true
        ? { id: 'mode', label: 'Advanced Anti Bypass', status: 'pass', detail: 'Postback verification is on. Completions are checked server to server.' }
        : { id: 'mode', label: 'Advanced Anti Bypass', status: 'warn', detail: 'Postback verification is off, so completions are trusted on the redirect alone.' },
    )

    // - the encrypted destination is what forces a completion back to OUR callback. without it the - \\
    // - visitor follows whatever the lootlabs dashboard says, so the owner needs to know.          - \\
    checks.push(
      typeof flags.lootlabs_data === 'string' && flags.lootlabs_data.length > 0
        ? { id: 'destination', label: 'Encrypted destination', status: 'pass', detail: 'Completions are forced back to your callback url.' }
        : { id: 'destination', label: 'Encrypted destination', status: 'warn', detail: 'Not generated. Visitors will follow the destination set in your Lootlabs dashboard, so make sure that is the callback url below.' },
    )

    if (!token) {
      checks.push({ id: 'token', label: 'API token', status: 'warn', detail: 'No API token saved, so the destination cannot be encrypted and visitors may land on your Lootlabs dashboard destination instead.' })
      return { ok: false, checks }
    }

    try {
      const res = await fetch(__url_encryptor_endpoint, {
        method : 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body   : JSON.stringify({ destination_url: 'https://example.com/', api_token: token }),
        signal : AbortSignal.timeout(6000),
      })
      if (res.status === 401 || res.status === 403) {
        checks.push({ id: 'token', label: 'API token', status: 'fail', detail: 'Lootlabs rejected this token. Copy it again from Profile Settings.' })
      } else if (!res.ok) {
        checks.push({ id: 'token', label: 'API token', status: 'fail', detail: `Lootlabs answered http_${res.status}.` })
      } else {
        const body = await res.json().catch(() => null) as { type?: string } | null
        checks.push(
          body?.type === 'created'
            ? { id: 'token', label: 'API token', status: 'pass', detail: 'Token accepted and the destination encryptor is working.' }
            : { id: 'token', label: 'API token', status: 'fail', detail: 'Lootlabs replied in an unexpected shape. The API contract changed.' },
        )
      }
    } catch (e) {
      checks.push({ id: 'token', label: 'API token', status: 'fail', detail: `Could not reach Lootlabs (${(e as Error).message}).` })
    }

    return { ok: checks.every(c => c.status === 'pass'), checks }

  },

}
