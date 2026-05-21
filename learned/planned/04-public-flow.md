# 04 — Public flow

## Public path conventions

| Path | Type | What it serves |
|---|---|---|
| `/r/<slug>` | Next.js page (`app/r/[slug]/page.tsx`) | The landing UI. Renders Turnstile + checkpoint chain progress + Continue CTA. |
| `/api/v3/r/<slug>/bootstrap` | GET JSON | Returns reward metadata, total checkpoints, Turnstile sitekey. |
| `/api/v3/r/<slug>/start` | POST JSON | `{ turnstile_token, visitor_id, browser, device_tab_type }` → creates `reward_clicks` row, returns `{ click_token, step_url }`. |
| `/api/v3/r/<slug>/step/[idx]` | GET (302) | `?ct=<click_token>` → 302 to the provider URL for this position (with provider-specific hash injection). |
| `/api/v3/r/<slug>/callback` | GET (302) | `?ct=<click_token>&step=<n>&hash=<provider_hash>` → server-side verifies via provider adapter, inserts `reward_completions`, 302 to next step or `/r/<slug>/done`. |
| `/api/v3/r/<slug>/finish` | POST JSON | `{ click_token }` → if all checkpoints complete, mint a `users` row with `user_key`, return `{ script_key, expires_at }`. |
| `/r/<slug>/done` | Next.js page | Renders the issued key with Copy button + countdown to expiry. |

All public paths added to `__public_paths` in [`middleware.ts`](../../lua-aegis/middleware.ts) so JWT auth is bypassed.

## State machine

```
                  ┌──────────────┐
                  │ in_progress  │
                  └──────┬───────┘
                         │
       ┌─────────────────┼─────────────────┐
       │                 │                 │
   verify ok         verify fail       no callback 30min
       │                 │                 │
       ▼                 ▼                 ▼
   next step       reward_clicks      reward_clicks
   OR finish       .status='blocked'  .status='abandoned'
```

## Step dispatch (`/step/[idx]`)

```ts
async function handle_step(slug: string, idx: number, ct: string) {
  const click   = await reward_clicks.by_token(ct)
  if (!click || click.status !== 'in_progress')             return 404
  const reward  = await rewards.by_id(click.reward_id)
  if (reward.slug !== slug)                                  return 404
  const cp      = await reward_checkpoints.at_position(reward.id, idx)
  if (!cp)                                                   return 404

  // - dispatch to the adapter for the redirect URL - \\
  const adapter = ProviderAdapters[cp.provider]
  const cred    = await reward_provider_credentials.by_id(cp.credential_id)
  const url     = adapter.build_redirect_url(cp, click.click_token, cred.config)
  return Response.redirect(url, 302)
}
```

## Callback dispatch (`/callback`)

```ts
async function handle_callback(slug: string, ct: string, step: number, hash: string) {
  const click   = await reward_clicks.by_token(ct)
  if (!click || click.status !== 'in_progress')             return 400

  // - tuple-binding check: visitor_id + ip_hash must match start - \\
  const current_ip_hash = hash_ip(req.ip, env.SESSION_SECRET)
  if (click.ip_hash !== current_ip_hash)                    return reject(click, 'ip_drift')

  const cp      = await reward_checkpoints.at_position(click.reward_id, step)
  const cred    = await reward_provider_credentials.by_id(cp.credential_id)
  const adapter = ProviderAdapters[cp.provider]
  const ok      = await adapter.verify_completion(click.click_token, hash, cred.config)
  if (!ok)                                                  return reject(click, 'verify_failed')

  await reward_completions.insert({
    click_id     : click.id,
    checkpoint_id: cp.id,
    provider_hash: hash,
  })

  // - more steps? next. else mark click done, redirect to /finish path. - \\
  const total   = await reward_checkpoints.count(click.reward_id)
  if (step < total) return Response.redirect(`/api/v3/r/${slug}/step/${step + 1}?ct=${ct}`, 302)
  return Response.redirect(`/r/${slug}/done?ct=${ct}`, 302)
}
```

## Finish (`/finish`)

```ts
async function handle_finish(slug: string, ct: string) {
  const click       = await reward_clicks.by_token(ct)
  if (!click)                                                return 404
  const completions = await reward_completions.by_click(click.id)
  const reward      = await rewards.by_id(click.reward_id)
  const total       = await reward_checkpoints.count(reward.id)
  if (completions.length < total)                            return 400

  // - mint a user row in the existing users table - \\
  const expires_at  = Math.floor(Date.now() / 1000) + reward.reward_duration_s
  const script_key  = generate_script_key()  // - 32-char alphanumeric, existing helper - \\
  const user_row    = await users.insert({
    project_id      : reward.project_id,
    user_key        : script_key,
    status          : 'active',
    auth_expire     : expires_at,
    reward_id       : reward.id,
    reward_click_id : click.id,
  })

  // - mark click as completed - \\
  await reward_clicks.update(click.id, { status: 'completed', finished_at: new Date() })

  return ok_response({ script_key, expires_at })
}
```

The `users` row is the SAME shape the loader already validates against. **Zero loader changes needed.**

## Landing page (`app/r/[slug]/page.tsx`)

Reuse the existing squircle modals + Tailwind tokens. Layout:

```
┌──────────────────────────────────────────────────────┐
│  [Project logo] [Reward name]                         │
│  ─────────────                                        │
│  ○──●──○──○  3 of 4 checkpoints                       │
│                                                       │
│  Step 3: <Provider> — <checkpoint.name>               │
│  Click Continue → you'll go to <provider>, complete   │
│  the ad, and come back here automatically.            │
│                                                       │
│             ┌──────────────────────┐                  │
│             │ Continue to <provider│                  │
│             └──────────────────────┘                  │
│                                                       │
│  [Cloudflare Turnstile widget, invisible]            │
└──────────────────────────────────────────────────────┘
```

After finish (`/r/<slug>/done`):

```
┌──────────────────────────────────────────────────────┐
│  ✓ Key issued                                         │
│  ─────────────                                        │
│  Your key:                                            │
│  ┌───────────────────────────────────┐  [Copy]       │
│  │ aB3kF...32chars                   │               │
│  └───────────────────────────────────┘                │
│  Expires in 5h 59m (auto-renews if you re-claim)     │
└──────────────────────────────────────────────────────┘
```

## Security envelope on the public flow

- All endpoints are JWT-anonymous (no cookie required) — auth is via `click_token`.
- Linkvertise's 10-second hash window means our `/callback` must verify-then-redirect **in under 10s**. Don't put slow middleware on this path.
- Tuple binding (`visitor_id`, `ip_hash`, optionally `discord_user_id`) is checked at every step. Drift → `reward_clicks.status='blocked'`.
- See [`06-anti-bypass.md`](./06-anti-bypass.md) for the per-setting enforcement details.
