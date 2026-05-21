'use client'

// - settings context — shared account + session state across all /settings/* routes - \\
import { createContext, useContext } from 'react'
import type { account_detail }      from '@/models'
import type { session_user }        from '@/components/layout/topbar'

interface settings_context_value {
  user           : session_user | null
  account        : account_detail | null
  account_loading: boolean
  on_plan_update : (plan: account_detail['plan']) => void
}

export const SettingsContext = createContext<settings_context_value>({
  user           : null,
  account        : null,
  account_loading: true,
  on_plan_update : () => {},
})

/**
 * @description consume shared settings context — user, account, loading state, plan updater
 * @returns {settings_context_value}
 */
export function useSettingsContext(): settings_context_value {

  return useContext(SettingsContext)

}
