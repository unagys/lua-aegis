import { createClient, SupabaseClient } from '@supabase/supabase-js'

// - singleton admin client (service_role — bypasses RLS) - \\
// - used server-side only; never expose service_role key to the browser - \\

let __admin_client: SupabaseClient | null = null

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
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY

    if (!url || !key) {
      throw new Error(
        '[ - SUPABASE - ] missing env vars: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY',
      )
    }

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
