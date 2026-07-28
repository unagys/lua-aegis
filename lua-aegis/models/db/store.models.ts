// - store (account-level self-serve checkout, native gateways) DB row interfaces - \\

export type store_order_status  = 'pending' | 'completed' | 'pending_capacity' | 'refunded' | 'failed'
export type store_order_source  = 'checkout' | 'promo'
export type store_discount_kind = 'free' | 'percent' | 'flat'
export type store_gateway_id    = 'paypal' | 'stripe' | 'midtrans' | 'xendit' | 'tebex'
export type store_gateway_mode  = 'sandbox' | 'live'

export interface store_config_row {
  account_id     : string
  enabled        : boolean
  require_discord: boolean
  tos_text       : string | null   // - seller's own Terms; null = fall back to the platform /terms link - \\
  privacy_text   : string | null   // - seller's own Privacy Policy; null = platform /privacy-policy link - \\
  brand_name     : string | null   // - hub name shown on the storefront painting - \\
  brand_product  : string | null   // - what the hub sells, shown under the name - \\
  brand_logo_url : string | null   // - serve url for store-logos/{account_id} (?v= stamped) - \\
  brand_banner_url: string | null  // - serve url for store-banners/{account_id}; null = default painting - \\
  preview_token  : string | null   // - opens the storefront while enabled is false; null = no preview link - \\
  created_at     : string
  updated_at     : string
}

export interface store_gateway_row {
  account_id : string
  gateway    : store_gateway_id
  credentials: string | null      // - encrypted JSON blob - \\
  mode       : store_gateway_mode
  enabled    : boolean
  created_at : string
  updated_at : string
}

export interface store_product_row {
  id           : string
  account_id   : string
  project_id   : string
  script_id    : string | null   // - optional pin; null = mint against the project's first script - \\
  label        : string
  duration_days: number | null    // - null = permanent key - \\
  amount_cents : number           // - real charge amount - \\
  currency     : string
  active       : boolean
  sort_order   : number
  created_at   : string
  updated_at   : string
}

export interface store_discount_row {
  id             : string
  account_id     : string
  code           : string
  kind           : store_discount_kind
  amount         : number           // - percent 0-100 or flat cents - \\
  bonus_days     : number
  max_redemptions: number | null
  redeemed_count : number
  expires_at     : number | null
  active         : boolean
  created_at     : string
  updated_at     : string
}

export interface store_order_row {
  id               : string
  account_id       : string
  product_id       : string | null
  discount_id      : string | null
  gateway          : store_gateway_id | null
  script_id        : string | null
  project_id       : string | null
  duration_days    : number | null
  label            : string | null
  order_ref        : string
  external_ref     : string | null
  buyer_discord_id : string | null
  minted_key       : string | null
  claim_token      : string | null
  amount_cents     : number | null
  currency         : string | null
  status           : store_order_status
  source           : store_order_source
  is_test          : boolean        // - preview session or sandbox gateway; excluded from Sales revenue - \\
  created_at       : string
  updated_at       : string
}
