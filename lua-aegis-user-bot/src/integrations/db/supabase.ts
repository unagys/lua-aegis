import { createClient, SupabaseClient } from '@supabase/supabase-js'

// - Supabase service-role singleton — bot uses this ONLY for the bot_guild_configs table.            - \\
// - all other reads/writes (users, projects, sessions, ...) go via the lua-aegis HTTP API per CLAUDE.md. - \\

let __admin_client: SupabaseClient | null = null

/**
 * @description return the singleton service-role Supabase client. throws if env vars are missing.
 *   never expose SUPABASE_SERVICE_ROLE_KEY to anything that isn't this bot's process.
 * @returns {SupabaseClient}
 */
export function get_supabase(): SupabaseClient {

  if (!__admin_client) {

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY

    if (!url || !key) {
      throw new Error('[ - SUPABASE - ] missing env vars: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY')
    }

    __admin_client = createClient(url, key, {
      auth: {
        autoRefreshToken  : false,
        persistSession    : false,
        detectSessionInUrl: false,
      },
    })

  }

  return __admin_client

}
