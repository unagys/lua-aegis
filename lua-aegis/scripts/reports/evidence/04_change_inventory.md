# Change inventory

Numbers come from `git -c core.pager=cat diff --numstat` (tracked, working tree vs HEAD) and from
`wc -l` for the untracked new files (a new file's whole line count equals its added lines). Paths are
relative to the repo root `lua-aegis-stack/`.

## Tracked changes (`git diff --numstat`)

| File | +added | −removed | Purpose |
|---|---:|---:|---|
| lua-aegis/app/(dashboard)/marketplace/_components.tsx | 2 | 2 | Marketplace section header: icon tint + subtitle indent tweak. |
| lua-aegis/app/(dashboard)/marketplace/discounts/page.tsx | 65 | 2 | Discount editor gains a HeroUI `DatePicker`/`DateField` (drives the new `@internationalized/date` dep) for expiry dates. |
| lua-aegis/app/(dashboard)/marketplace/products/page.tsx | 70 | 4 | Product pricing gains a currency picker (USD/IDR-led list) + tab icon restyle. |
| lua-aegis/app/(dashboard)/marketplace/sales/page.tsx | 1 | 1 | Sales tab icon size/weight tweak. |
| lua-aegis/app/(dashboard)/marketplace/storefront/branding/page.tsx | 13 | 10 | Branding upload page: 2 MB logo/banner caps + downscale-before-upload wiring. |
| lua-aegis/app/(dashboard)/marketplace/storefront/layout.tsx | 4 | 3 | Storefront tab shop icon + opaque card-frame color-mix comment/opacity fix. |
| lua-aegis/app/(dashboard)/settings/api_tokens/page.tsx | 8 | 10 | API tokens page: drop the header `Separator`, restyle the empty state. |
| lua-aegis/components/dashboard/dashboard_overview.tsx | 66 | 8 | Dashboard overview: add Global/Devices/Cpu/Gamepad solar icons + related overview blocks. |
| lua-aegis/components/marketing/pricing_section.tsx | 2 | 0 | Register the `Shop` icon for a pricing feature bullet. |
| lua-aegis/controller/v3/store/_store_common.ts | 45 | 1 | Add `require_marketplace_owner` + `account_has_marketplace` and fold the paid check into `resolve_store_access`. |
| lua-aegis/controller/v3/store/v3.store_banner.controller.ts | 3 | 3 | Gate banner upload + delete behind `require_marketplace_owner`. |
| lua-aegis/controller/v3/store/v3.store_checkout.controller.ts | 4 | 0 | Gate the discount-check endpoint behind `resolve_store_access`. |
| lua-aegis/controller/v3/store/v3.store_logo.controller.ts | 8 | 8 | Gate logo upload + delete behind the owner gate; keep the 2 MB cap + magic-byte sniff. |
| lua-aegis/controller/v3/store/v3.store_manage.controller.ts | 4 | 5 | `__authorize` now routes through `require_marketplace_owner`. |
| lua-aegis/controller/v3/store/v3.store_oauth.controller.ts | 4 | 1 | Gate buyer OAuth start behind `account_has_marketplace`. |
| lua-aegis/controller/v3/store/v3.store_overview.controller.ts | 2 | 2 | Gate the overview read behind `require_marketplace_owner` (`projects_view`). |
| lua-aegis/core/loader/build_bootstrap.ts | 43 | 13 | Bootstrap picks obfuscated vs plain loader template by `NODE_ENV`; adds `statSync` path handling. |
| lua-aegis/core/security/workspace_access.ts | 3 | 3 | Widen `workspace_access_error` to also carry `402` / `UPGRADE_REQUIRED`. |
| lua-aegis/lib/docs_search_index.ts | 98 | 2 | Add docs-search entries (Invite Rewards API reference, etc.). |
| lua-aegis/lib/marketing_content.ts | 2 | 1 | Add the `shop` icon + a "Storefront + payments" feature bullet. |
| lua-aegis/lib/plan_limits.ts | 17 | 0 | Add the per-plan `marketplace` flag + `plan_has_marketplace` helper. |
| lua-aegis/package.json | 1 | 0 | Declare `@internationalized/date@^3.12.1`. |
| **Tracked subtotal** | **465** | **79** | 22 files changed, 465 insertions(+), 79 deletions(−). |

## Untracked new files

| File | +added | −removed | Purpose |
|---|---:|---:|---|
| lua-aegis/app/(dashboard)/marketplace/layout.tsx | 58 | 0 | New client-side gate: renders an upgrade card (and holds back until the workspace resolves) when the active plan can't sell. |
| lua-aegis/scripts/reports/pdf/render_prerelease_review.py | 49 | 0 | Renderer script that builds the pre-release review PDF from its content module. |
| lua-aegis/scripts/reports/pdf/report_content_prerelease_review.py | 318 | 0 | Content/layout definition for the 8-page pre-release marketplace-gate review PDF. |

> `scripts/reports/evidence/` (this pack) is also untracked but is the deliverable folder itself, not a
> reviewed source change, so it is excluded from the inventory above.

## Totals

- Tracked: **22 files**, **+465 / −79**.
- Untracked source additions counted here: **3 files**, **+425** new lines.
