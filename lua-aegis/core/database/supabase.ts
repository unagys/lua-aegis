import { createClient, SupabaseClient } from '@supabase/supabase-js'

// - singleton admin client (service_role — bypasses RLS) - \\
// - used server-side only; never expose service_role key to the browser - \\

let __admin_client: SupabaseClient | null = null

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
    })
  }
  return __admin_client
}

export type { SupabaseClient }
