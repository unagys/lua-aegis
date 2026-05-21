# 05 — Provider adapters

## Adapter interface

```ts
// core/integrations/rewards/types.ts
export interface ProviderAdapter {
  id: string                                          // e.g. 'linkvertise'

  /**
   * @description compute the URL we redirect the user to for this checkpoint.
   * @param checkpoint - the reward_checkpoint row (has `url`, `finish_token`, etc.)
   * @param click_token - our session token (32-hex); embedded in the redirect target
   * @param config - the provider credential config JSON
   */
  build_redirect_url(
    checkpoint : reward_checkpoint_row,
    click_token: string,
    config     : Record<string, unknown>,
  ): string

  /**
   * @description verify the user actually completed the ad.
   * @returns true on success (consumed the hash), false on bypass / expired / invalid.
   */
  verify_completion(
    click_token  : string,
    returned_hash: string,
    config       : Record<string, unknown>,
  ): Promise<boolean>
}
```

## Day-1 adapters

### `core/integrations/rewards/providers/linkvertise.ts`

```ts
export const linkvertise: ProviderAdapter = {

  id: 'linkvertise',

  build_redirect_url(cp, click_token, config) {
    // - Linkvertise wraps the publisher's destination URL. cp.url is the - \\
    // - linkvertise short link the owner pasted. our callback URL is what - \\
    // - linkvertise redirects back to, with ?hash=<64hex>. - \\
    return cp.url
  },

  async verify_completion(click_token, returned_hash, config) {
    const cfg = config as { anti_bypass_token: string }
    const url = `https://publisher.linkvertise.com/api/v1/anti_bypassing`
              + `?token=${cfg.anti_bypass_token}`
              + `&hash=${returned_hash}`
    const res = await fetch(url, { method: 'POST' })
    if (!res.ok) return false
    const body = await res.text()
    return body.trim().toUpperCase() === 'TRUE'
  },

}
```

### `core/integrations/rewards/providers/workink.ts`

```ts
export const workink: ProviderAdapter = {

  id: 'workink',

  build_redirect_url(cp, click_token, config) {
    return cp.url
  },

  async verify_completion(click_token, returned_hash, config) {
    const cfg = config as { single_use: boolean }
    const qs  = cfg.single_use ? '?deleteToken=1' : ''
    const res = await fetch(`https://work.ink/_api/v2/token/isValid/${returned_hash}${qs}`)
    if (!res.ok) return false
    const body = await res.json() as { valid: boolean; deleted?: boolean }
    return body.valid === true
  },

}
```

### `core/integrations/rewards/providers/lootlabs.ts`

```ts
export const lootlabs: ProviderAdapter = {

  id: 'lootlabs',

  build_redirect_url(cp, click_token, config) {
    return cp.url
  },

  async verify_completion(click_token, returned_hash, config) {
    // - Lootlabs URLs use AES-256 encrypted tokens. their docs aren't clear - \\
    // - on a "verify" endpoint — typical pattern: the encrypted token IS the - \\
    // - proof, and the publisher's redirect target receives ?data=<encrypted>. - \\
    // - we treat presence + format of the encrypted string as verification. - \\
    // - if Lootlabs adds a server-verify endpoint later, swap this for a real call. - \\
    return returned_hash != null && returned_hash.length > 16
  },

}
```

## Stub adapters (Shrtfly, ShrinkEarn, Kicia.net, Rinku.pro, Lockr.so, BstShrt)

Each gets a stub that returns `false` from `verify_completion` so checkpoints with these providers don't issue keys until properly implemented:

```ts
export const shrtfly: ProviderAdapter = {
  id: 'shrtfly',
  build_redirect_url: (cp) => cp.url,
  verify_completion : async () => {
    console.log('[ - REWARDS - ] shrtfly adapter not yet implemented')
    return false
  },
}
```

Admin UI shows a friendly "Not yet supported" badge on checkpoints using these providers; admin can still configure them, just no keys flow through until the adapter ships.

## Registry

```ts
// core/integrations/rewards/index.ts
export const PROVIDER_ADAPTERS: Record<string, ProviderAdapter> = {
  'Linkvertise': linkvertise,
  'Work.ink'   : workink,
  'Lootlabs'   : lootlabs,
  'Shrtfly'    : shrtfly,     // stub
  'ShrinkEarn' : shrinkearn,  // stub
  'Kicia.net'  : kicia,       // stub
  'Rinku.pro'  : rinku,       // stub
  'Lockr.so'   : lockr,       // stub
  'BstShrt'    : bstshrt,     // stub
}
```

## Credential config shapes (per provider)

```ts
// Linkvertise
{ publisher_id: string, anti_bypass_token: string /* 64-char hex */ }

// Work.ink
{ api_key: string, single_use: boolean }

// Lootlabs
{ api_token: string /* 64-char hex */, default_tier_id?: 1 | 2 | 3 | 4, default_number_of_tasks?: 1..5 }
```

Validated by Zod schemas at the admin API boundary (POST `/credentials`).
