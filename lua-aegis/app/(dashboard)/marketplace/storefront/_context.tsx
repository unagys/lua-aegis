'use client'

// - shared storefront state. the layout owns the single fetch of /api/v3/store/manage and hands it to - \\
// - the Branding / Payment methods / Legal sub-pages, so switching tabs doesn't refetch everything.    - \\

import { createContext, useContext } from 'react'

export interface gw_field { key: string; label: string; secret: boolean; hint?: string }

export interface gateway {
  id            : string
  label         : string
  fields        : gw_field[]
  connected     : boolean
  creds_state   : 'unset' | 'unreadable' | 'ok'
  enabled       : boolean
  mode          : 'sandbox' | 'live'
  /** - what the CREDENTIALS say, which wins over the saved mode for key-prefixed gateways. - */
  effective_mode: 'sandbox' | 'live'
  /** - saved mode disagrees with the credentials (e.g. a test key stored as Live). - */
  mode_mismatch : boolean
  webhook_url   : string
}

export interface manage_data {
  enabled          : boolean
  require_discord  : boolean
  tos_text         : string
  privacy_text     : string
  brand_name       : string
  brand_product    : string
  brand_logo_url   : string | null
  brand_banner_url : string | null
  store_url        : string
  /** - null until the owner creates one; opens the store while enabled is false. - */
  preview_url      : string | null
  /** - published store whose every usable payment method is sandbox. - */
  live_with_sandbox: boolean
  gateways         : gateway[]
  projects         : { id: string }[]
}

export interface storefront_ctx {
  data    : manage_data
  busy    : boolean
  set_busy: (v: boolean) => void
  reload  : () => void
  /** - optimistic PATCH of /api/v3/store/manage; rolls back by reloading on failure. - */
  patch   : (body: Partial<manage_data>) => Promise<boolean>
}

export const StorefrontContext = createContext<storefront_ctx | null>(null)

/**
 * @description read the storefront context provided by the storefront layout.
 * @returns {storefront_ctx} the shared store config + mutation helpers.
 */
export function useStorefront(): storefront_ctx {

  const ctx = useContext(StorefrontContext)
  if (!ctx) throw new Error('useStorefront must be used inside the storefront layout')
  return ctx

}
