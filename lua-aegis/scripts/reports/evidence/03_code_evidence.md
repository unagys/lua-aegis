# Code evidence — marketplace paid-gate pre-release review

Every excerpt below was read from the working tree with `grep -n` / `sed -n`. Line numbers are the
real numbers those commands returned. Paths are relative to `lua-aegis/`.

---

## Claim 1 — `require_marketplace_owner` exists and throws 402 `UPGRADE_REQUIRED`

- **Verdict:** confirmed
- **File:** `controller/v3/store/_store_common.ts`
- **Lines:** 37-45

```ts
export async function require_marketplace_owner(req: NextRequest, permission: workspace_permission): Promise<string> {

  const context = await require_account_scope_permission(req, permission)

  if (!(await account_has_marketplace(context.owner_id))) {
    throw new workspace_access_error(402, 'UPGRADE_REQUIRED', 'Marketplace is available on the Pro plan and above')
  }

  return context.owner_id
```

---

## Claim 2 — `account_has_marketplace` fails closed to `free` on a missing/errored registry row

- **Verdict:** confirmed
- **File:** `controller/v3/store/_store_common.ts`
- **Lines:** 23-28

```ts
export async function account_has_marketplace(account_id: string): Promise<boolean> {

  const plan = (await account_registry.registry_by_uuid(account_id).catch(() => null))?.plan ?? 'free'
  return plan_has_marketplace(plan)

}
```

The `.catch(() => null)` swallows a DAL error and the `?? 'free'` defaults a missing row to `free`, so
both the error and the null-row paths resolve to the lowest-privilege plan.

---

## Claim 3 — `resolve_store_access` ANDs in the paid check, so a downgraded store closes

- **Verdict:** confirmed
- **File:** `controller/v3/store/_store_common.ts`
- **Lines:** 174-185

```ts
export async function resolve_store_access(req: NextRequest, account_id: string): Promise<{ cfg: store_config | null; open: boolean; preview: boolean }> {

  const cfg     = await get_store_config(account_id).catch(() => null)
  const preview = is_preview_request(req, cfg)

  // - a downgraded seller's shop front closes even while enabled. status/claim/webhook skip this helper - \\
  // - on purpose, so orders already paid for still mint and hand over their key.                         - \\
  const paid    = await account_has_marketplace(account_id)

  return { cfg, open: paid && !!cfg && (cfg.enabled || preview), preview }

}
```

`open` is only true when `paid` is true, so losing the plan closes the public store even if `cfg.enabled`.

---

## Claim 4 — every owner-side store handler calls `require_marketplace_owner`

- **Verdict:** confirmed

### `v3.store_manage.controller.ts` — line 54

```ts
async function __authorize(req: NextRequest): Promise<string> {

  return require_marketplace_owner(req, 'projects_manage')

}
```

### `v3.store_banner.controller.ts` — lines 45 and 101 (upload + delete)

```ts
export async function handle_store_banner_upload(req: NextRequest): Promise<NextResponse> {
  let owner_id: string
  try { owner_id = await require_marketplace_owner(req, 'projects_manage') }
  catch (error) { return workspace_error_response(error) }
```

```ts
export async function handle_store_banner_delete(req: NextRequest): Promise<NextResponse> {
  let owner_id: string
  try { owner_id = await require_marketplace_owner(req, 'projects_manage') }
  catch (error) { return workspace_error_response(error) }
```

### `v3.store_logo.controller.ts` — lines 45 and 101 (upload + delete)

```ts
export async function handle_store_logo_upload(req: NextRequest): Promise<NextResponse> {
  let owner_id: string
  try { owner_id = await require_marketplace_owner(req, 'projects_manage') }
  catch (error) { return workspace_error_response(error) }
```

```ts
export async function handle_store_logo_delete(req: NextRequest): Promise<NextResponse> {
  let owner_id: string
  try { owner_id = await require_marketplace_owner(req, 'projects_manage') }
  catch (error) { return workspace_error_response(error) }
```

### `v3.store_overview.controller.ts` — line 30

```ts
  let owner_id: string
  try { owner_id = await require_marketplace_owner(req, 'projects_view') }
  catch (error) { return workspace_error_response(error, hdrs) }
```

All five owner-side handlers (manage, banner ×2, logo ×2, overview) route through the gate.

---

## Claim 5 — the discount-check endpoint is gated

- **Verdict:** confirmed
- **File:** `controller/v3/store/v3.store_checkout.controller.ts`
- **Lines:** 260-262 (inside `handle_store_discount_check`)

```ts
  // - same gate as the rest of the shop front, otherwise a closed store still answers "is this code real?" - \\
  const { open } = await resolve_store_access(req, params.account_uuid)
  if (!open) return NextResponse.json(models.err_response('Store unavailable', 'STORE_DISABLED'), { status: 400 })
```

`resolve_store_access` carries the paid check (Claim 3), so a downgraded seller's discount endpoint closes.

---

## Claim 6 — buyer OAuth start is gated

- **Verdict:** confirmed
- **File:** `controller/v3/store/v3.store_oauth.controller.ts`
- **Lines:** 52-55

```ts
  const cfg = await get_store_config(params.account_uuid).catch(() => null)
  if (!cfg || !cfg.enabled) return new NextResponse('store not found', { status: 404 })
  // - don't send a buyer to Discord for a store that can't sell — checkout would reject them on return. - \\
  if (!(await account_has_marketplace(params.account_uuid))) return new NextResponse('store not found', { status: 404 })
```

---

## Claim 7 — `workspace_access_error` widened to `402 | UPGRADE_REQUIRED`

- **Verdict:** confirmed
- **File:** `core/security/workspace_access.ts`
- **Lines:** 24-28

```ts
export class workspace_access_error extends Error {
  status: 401 | 402 | 403 | 404
  code  : 'UNAUTHORIZED' | 'UPGRADE_REQUIRED' | 'FORBIDDEN' | 'NOT_FOUND'

  constructor(status: 401 | 402 | 403 | 404, code: 'UNAUTHORIZED' | 'UPGRADE_REQUIRED' | 'FORBIDDEN' | 'NOT_FOUND', message: string) {
```

Both the `status` and `code` unions now include the 402 / `UPGRADE_REQUIRED` pair.

---

## Claim 8 — `workspace_error_response` passes status + code straight through, so 402 survives

- **Verdict:** confirmed
- **File:** `controller/v3/workspaces/v3.workspace_helpers.ts`
- **Lines:** 27-29

```ts
  if (error instanceof workspace_access_error) {
    return NextResponse.json(models.err_response(error.message, error.code), { status: error.status, headers })
  }
```

`error.status` (402) and `error.code` (`UPGRADE_REQUIRED`) are forwarded unchanged — no clamping to 401/403.

---

## Claim 9 — `plan_has_marketplace` + the `marketplace` flag (false for free/starter, true for pro/pro_plus/max)

- **Verdict:** confirmed
- **File:** `lib/plan_limits.ts`
- **Flag per plan:** free `36:false`, starter `50:false`, pro `64:true`, pro_plus `78:true`, max `92:true`
- **Helper:** lines 225-229

```ts
export function plan_has_marketplace(plan: account_plan): boolean {

  return PLAN_LIMITS[plan].marketplace

}
```

`grep -n` on the `marketplace:` lines confirms the flag layout:

```
24:  free: {        36:    marketplace        : false,
38:  starter: {     50:    marketplace        : false,
52:  pro: {         64:    marketplace        : true,
66:  pro_plus: {    78:    marketplace        : true,
80:  max: {         92:    marketplace        : true,
```

---

## Claim 10 — the new client gate

- **Verdict:** confirmed
- **File:** `app/(dashboard)/marketplace/layout.tsx` (new, untracked)
- **Lines:** 43-58 (the gate branch)

```tsx
  if (!plan_has_marketplace(active.plan)) {
    return (
      <div className="w-full space-y-6">
        <SectionHeader title={__title} subtitle={__subtitle} />
        <Card>
          <Card.Content className="flex flex-col items-center justify-center gap-4 py-16">
            ...
              <p className="text-sm font-medium text-foreground/50">Marketplace is a paid feature</p>
              <p className="text-xs text-foreground/25 mt-1">Upgrade to the Pro plan to open a storefront and sell access to your scripts.</p>
```

The layout also holds the render back while the workspace resolves (lines 32-40) so a free workspace
never flashes the real tab before the gate closes.

---

## Claim 11 — logo ceiling is 2 MB on BOTH sides and magic-byte sniffing survived

- **Verdict:** confirmed

### Server — `controller/v3/store/v3.store_logo.controller.ts`

2 MB cap constant (line 16) and accepted mimes (line 17):

```ts
const __max_logo_bytes      = 2 * 1024 * 1024
const __accepted_logo_mimes = new Set(['image/webp', 'image/png', 'image/jpeg'])
```

Magic-byte sniffing (lines 26-30) plus the post-read size re-check and sniff enforcement (lines 62-73):

```ts
function __sniff_image_mime(buf: Buffer): string | null {
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (buf.length >= 8  && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf.length >= 3  && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
```

```ts
  if (file.size > __max_logo_bytes) {
    return NextResponse.json(models.err_response('Image is too large (max 2 MB)', 'TOO_LARGE'), { status: 413 })
  ...
  // - re-check post-read (a declared size can lie) before touching storage. - \\
  if (buf.length === 0 || buf.length > __max_logo_bytes) {
    return NextResponse.json(models.err_response('Image is too large (max 2 MB)', 'TOO_LARGE'), { status: 413 })
  const mime = __sniff_image_mime(buf)
```

### Client — `app/(dashboard)/marketplace/storefront/branding/page.tsx`

Matching 2 MB cap (line 19) and the client-side enforcement after downscale (lines 192-193):

```tsx
const __max_logo_bytes   = 2 * 1024 * 1024
...
      const shrunk = await downscale_image(file, __logo_max_width, __max_logo_bytes)
      if (shrunk.size > __max_logo_bytes) { toast.danger('Image is too large (max 2 MB)'); return }
```

Both sides pin 2 MB; the server still sniffs real bytes rather than trusting the multipart Content-Type.

---

## Claim 12 — OPEN GAP: plan expiry never rewrites the stored plan, so an expired-but-still-`pro` seller keeps selling

- **Verdict:** confirmed (the gap is real)

### Side A — `account_has_marketplace` reads only `.plan`

`controller/v3/store/_store_common.ts` lines 23-28:

```ts
export async function account_has_marketplace(account_id: string): Promise<boolean> {

  const plan = (await account_registry.registry_by_uuid(account_id).catch(() => null))?.plan ?? 'free'
  return plan_has_marketplace(plan)

}
```

It consults `registry_by_uuid(...).plan` only. If the stored `plan` still says `pro` after expiry, the
gate returns `true`. There is no `expiry` comparison anywhere in this helper.

### Side B — `workspace_access.ts` enforces `plan_expired_unix` only for MUTATING workspace methods

`core/security/workspace_access.ts` lines 85-89:

```ts
  if (__mutating_workspace_methods.has(req.method) && plan_expired_unix(owner.expiry_date_unix)) {
    throw new workspace_access_error(403, 'FORBIDDEN', "This workspace's plan has expired — it is currently read-only")
  }
```

The expiry check is gated behind `__mutating_workspace_methods.has(req.method)`. The store's own paid
gate (`account_has_marketplace`) never calls `plan_expired_unix`, and the buyer-facing selling paths do
not flow through this mutating-method branch — so an account whose stored `plan` is still `pro` after its
`expiry_date_unix` has passed continues to satisfy `plan_has_marketplace('pro') === true` and keeps
selling until something rewrites the stored plan.

---

## Claim 13 — `@internationalized/date` declared in `package.json` and installed version matches

- **Verdict:** confirmed
- **File:** `package.json` line 29; installed `node_modules/@internationalized/date/package.json`

```json
"@internationalized/date": "^3.12.1",
```

Installed version:

```json
"version": "3.12.1",
```

`^3.12.1` is satisfied by the installed `3.12.1`. (Consumed by the new HeroUI `DatePicker`/`DateField`
imports in `app/(dashboard)/marketplace/discounts/page.tsx`.)

---

## Summary

| # | Claim | Verdict |
|---|---|---|
| 1 | `require_marketplace_owner` throws 402 `UPGRADE_REQUIRED` | confirmed |
| 2 | `account_has_marketplace` fails closed to `free` | confirmed |
| 3 | `resolve_store_access` ANDs in the paid check | confirmed |
| 4 | all owner-side handlers call the gate (manage, banner ×2, logo ×2, overview) | confirmed |
| 5 | discount-check endpoint gated | confirmed |
| 6 | buyer OAuth start gated | confirmed |
| 7 | `workspace_access_error` widened to 402 / `UPGRADE_REQUIRED` | confirmed |
| 8 | `workspace_error_response` forwards status + code (402 survives) | confirmed |
| 9 | `plan_has_marketplace` false for free/starter, true for pro/pro_plus/max | confirmed |
| 10 | new client gate in marketplace `layout.tsx` | confirmed |
| 11 | 2 MB logo cap both sides + magic-byte sniffing | confirmed |
| 12 | OPEN GAP: expiry never rewrites stored plan | confirmed (gap is real) |
| 13 | `@internationalized/date` declared and installed version matches | confirmed |

All 13 claims verified against real source lines. No claim landed on "not verified".
