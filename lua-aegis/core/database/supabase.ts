import { createClient, SupabaseClient } from '@supabase/supabase-js'

// - singleton admin client (service_role — bypasses RLS) - \\
// - used server-side only; never expose service_role key to the browser - \\

let __admin_client: SupabaseClient | null = null

function __is_loopback_hostname(hostname: string): boolean {

  if (hostname === 'localhost' || hostname === '::1' || hostname === '[::1]') return true
  const octets = hostname.split('.')
  return octets.length === 4
    && octets[0] === '127'
    && octets.every(octet => /^\d{1,3}$/.test(octet) && Number(octet) <= 255)

}

function __database_credentials(): { key: string, url: string } {

  const private_url = process.env.DATABASE_REST_URL?.trim()
  const private_key = process.env.DATABASE_SERVICE_ROLE_KEY?.trim()
  const is_production = process.env.NODE_ENV === 'production'
  if (Boolean(private_url) !== Boolean(private_key)) {
    throw new Error('[ - DATABASE - ] DATABASE_REST_URL and DATABASE_SERVICE_ROLE_KEY must be set together')
  }
  if (is_production && (!private_url || !private_key)) {
    throw new Error('[ - DATABASE - ] production requires the private PostgREST endpoint')
  }

  const url = private_url || process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  const key = private_key || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!url || !key) {
    throw new Error('[ - DATABASE - ] missing PostgREST endpoint credentials')
  }

  let parsed_url: URL
  try {
    parsed_url = new URL(url)
  } catch {
    throw new Error('[ - DATABASE - ] invalid PostgREST endpoint URL')
  }
  if (!['http:', 'https:'].includes(parsed_url.protocol)
      || parsed_url.username
      || parsed_url.password) {
    throw new Error('[ - DATABASE - ] unsafe PostgREST endpoint URL')
  }

  if (is_production) {
    const hostname = parsed_url.hostname.toLowerCase()
    if (!__is_loopback_hostname(hostname)) {
      throw new Error('[ - DATABASE - ] production PostgREST endpoint must stay on loopback')
    }
    if (key.length < 32) throw new Error('[ - DATABASE - ] service role key is too short')
  }

  return { key, url: parsed_url.toString() }

}

// - force gzip on every PostgREST request. supabase-js calls the global fetch (undici), which does    - \\
// - NOT request compression by default → responses came back uncompressed: ~5.7x bigger on the wire   - \\
// - and billed as egress. injecting Accept-Encoding makes Supabase gzip the body; undici decompresses - \\
// - it transparently so callers still get clean JSON. server skips tiny bodies, so no overhead.       - \\
const __gzip_fetch: typeof fetch = (input, init) => {

  const __headers = new Headers(init?.headers)
  if (!__headers.has('Accept-Encoding')) __headers.set('Accept-Encoding', 'gzip')

  return fetch(input, { ...init, headers: __headers })
}

/**
 * @description get the singleton Supabase admin client (service_role, bypasses RLS)
 *   Call this only in API routes and server utilities — never in browser code.
 * @returns {SupabaseClient}
 */
export function get_supabase(): SupabaseClient {
  if (!__admin_client) {
    const { key, url } = __database_credentials()

    __admin_client = createClient(url, key, {
      auth: {
        autoRefreshToken : false,
        persistSession   : false,
        detectSessionInUrl: false,
      },
      global: {
        fetch: __gzip_fetch,
      },
    })
  }
  return __admin_client
}

export type { SupabaseClient }
