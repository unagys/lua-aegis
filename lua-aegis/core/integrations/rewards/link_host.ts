import { __provider_link_hosts } from '@/lib/constants'

// - locker-url host validation. lives in its own module rather than in the registry index because the - \\
// - provider adapters need it too, and importing the index from an adapter would close a cycle        - \\
// - (index -> adapters -> index).                                                                     - \\

export type link_host_verdict =
  | { ok: true }
  | { ok: false; reason: 'not_http' | 'unparseable' | 'host_mismatch'; expected: readonly string[] }

/**
 * @description validate that a locker url belongs to the provider it is filed under. the provider field
 *   decides how a completion is verified, so if the url could point anywhere then a trust-redirect
 *   provider becomes a free key: point it at something that bounces to our own callback and no provider
 *   is ever in the loop. providers with no known domain list are accepted unchanged.
 * @param {string} provider  provider id as stored on the checkpoint
 * @param {string} url       locker url to validate
 * @returns {link_host_verdict}
 */
export function check_provider_link_host(provider: string, url: string): link_host_verdict {

  const allow = __provider_link_hosts[provider]
  if (!Array.isArray(allow) || allow.length === 0) return { ok: true }

  const trimmed = (url ?? '').trim()
  if (trimmed.length === 0) return { ok: true }

  let host: string
  try {
    const parsed = new URL(trimmed)
    // - only http(s). a javascript: or data: url here would be handed to a visitor's browser. - \\
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, reason: 'not_http', expected: allow }
    }
    host = parsed.hostname.toLowerCase()
  } catch {
    return { ok: false, reason: 'unparseable', expected: allow }
  }

  // - exact host or a subdomain of an allowed domain. the leading dot keeps 'notlockr.so' out. - \\
  const matched = allow.some(d => host === d || host.endsWith(`.${d}`))
  return matched ? { ok: true } : { ok: false, reason: 'host_mismatch', expected: allow }

}
