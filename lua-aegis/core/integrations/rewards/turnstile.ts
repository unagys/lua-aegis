// - Cloudflare Turnstile siteverify for the reward visitor flow. used by handle_start when - \\
// - TURNSTILE_SITE_KEY is configured on the reward bootstrap (means the widget renders on    - \\
// - the landing page and the visitor's solved token gets POSTed back in /start).              - \\
// -                                                                                            - \\
// - gated on TURNSTILE_SECRET_KEY env. when unset, this module returns null and the caller     - \\
// - skips the check — graceful degradation matches IPQS.                                        - \\

const __siteverify_url = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'

let __warned_missing_secret = false

/**
 * @description verify a Turnstile token. returns null when TURNSTILE_SECRET_KEY is unset
 *   (logged once), true on valid, false on invalid/expired/spoofed.
 * @param {string}        token  - cf-turnstile-response from the widget
 * @param {string | null} ip     - visitor IP (optional, improves Cloudflare's bot model)
 * @returns {Promise<boolean | null>}
 */
export async function verify_turnstile(token: string, ip: string | null = null): Promise<boolean | null> {

  const secret = process.env.TURNSTILE_SECRET_KEY
  if (!secret) {
    if (!__warned_missing_secret) {
      __warned_missing_secret = true
      console.log('[ - REWARDS - ] TURNSTILE_SECRET_KEY not set; siteverify is a no-op')
    }
    return null
  }

  if (!token) return false

  try {
    const form = new URLSearchParams()
    form.set('secret',   secret)
    form.set('response', token)
    if (ip) form.set('remoteip', ip)

    const res = await fetch(__siteverify_url, {
      method : 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body   : form,
      signal : AbortSignal.timeout(3000),
    })
    if (!res.ok) {
      console.log(`[ - REWARDS - ] turnstile http_${res.status}`)
      return false
    }
    const body = await res.json() as { success?: boolean; 'error-codes'?: string[] }
    if (body.success !== true) {
      console.log(`[ - REWARDS - ] turnstile failed: ${(body['error-codes'] ?? []).join(',')}`)
      return false
    }
    return true
  } catch (e) {
    console.log('[ - REWARDS - ] turnstile fetch failed', (e as Error).message)
    return false
  }

}
