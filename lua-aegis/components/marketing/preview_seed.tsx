'use client'

// - preview-seed context for the marketing hero. lets the REAL dashboard pages (Projects / Users /  - \\
// - Rewards) render with curated sample data instead of fetching: when a seed is present, the page    - \\
// - hydrates its state from it and skips the network. value is always null in the real app, so this   - \\
// - changes nothing there — it only ever lights up inside the inert hero preview.                     - \\
import { createContext, useContext } from 'react'
import type { account_details_response, proj_users_item, rewards_response } from '@/models'

export interface PreviewSeed {
  // - account details payload the Projects (/scripts) page would normally fetch. - \\
  scripts?: account_details_response
  // - users payload the Users (/users) page would normally fetch. - \\
  users?  : { proj: proj_users_item[] }
  // - rewards payload the Rewards (/rewards) page would normally fetch. - \\
  rewards?: rewards_response
}

const PreviewSeedContext = createContext<PreviewSeed | null>(null)

export const PreviewSeedProvider = PreviewSeedContext.Provider

/**
 * @description read the marketing preview seed, if any. null in the real dashboard.
 * @returns {PreviewSeed | null}
 */
export function usePreviewSeed(): PreviewSeed | null {

  return useContext(PreviewSeedContext)

}
