# Invite Rewards setup simplification implementation plan

Date: 2026-08-07

Design: `docs/superpowers/specs/2026-08-07-invite-rewards-setup-design.md`

Tracking: BRY-89

## Outcome

Invite Rewards uses the panel already bound to the selected project, cash rewards use real ISO currencies in normal units, and public Discord sign-in reuses the dashboard OAuth callback registered for the VPS application.

## Constraints

- Do not touch the production database, VPS environment, service process, or Discord application settings during local implementation.
- Preserve the mandatory positive cash budget and existing maturation and anti-farm controls.
- Keep the standard v3 response envelope and existing route/controller split.
- Use additive database changes in a new migration; do not edit migrations 125, 126, or 131.
- Keep `reward_currency` as the internal `points` or `cash` wallet kind.
- Preserve existing personal Discord invite links.
- Preserve the unrelated `.codex/config.toml` worktree change.

## Task 1: resolve the project panel

Files:

- Update `lua-aegis/core/database/dal/bot_guild_panels.ts`.
- Update `lua-aegis/controller/v3/invites/v3.invite_config.controller.ts`.
- Update `lua-aegis/controller/v3/invites/v3.invite_public.controller.ts`.
- Add focused tests under `lua-aegis/test/`.

Add a deterministic resolver for the newest valid `bot_guild_panels` row matching a project. Return panel readiness from the owner config endpoint, block enabling when no panel exists, ignore the legacy invite-channel override, and use the same resolver for public invite creation.

## Task 2: add real cash currency codes

Files:

- Create a new numbered migration under `lua-aegis/core/database/migrations/`.
- Update `lua-aegis/models/db/invite_rewards.models.ts`.
- Update the invite wallet and config DALs as required.
- Add a shared currency helper under `lua-aegis/lib/`.
- Update migration contract and currency tests.

Add `cash_currency_code` to config and immutable `currency_code` stamps to wallet, ledger, and payout rows. Update the qualification, redemption, reversal, and payout database functions without weakening their locks or idempotency. Keep SQL functions `security definer` with a fixed search path and existing grants.

The Supabase CLI is unavailable in this workspace, so the migration will follow the repository's existing numbered migration convention. No SQL will run against production. The release checkpoint must audit existing cash rows before accepting the IDR backfill.

## Task 3: reuse dashboard Discord OAuth

Files:

- Update `lua-aegis/controller/v3/auth/v3.auth_by_discord.controller.ts`.
- Update `lua-aegis/controller/v3/invites/v3.invite_oauth.controller.ts` or replace it with a narrow start helper.
- Update `lua-aegis/app/invite/[slug]/invite.client.tsx` if the OAuth start URL changes.
- Add focused OAuth tests.

Introduce an invite-only purpose that uses the existing `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, and API-host callback. Verify nonce and invite token, request only `identify`, mint only the Invite Rewards visitor cookie, and redirect to the validated invite slug. Do not enter account login, linking, token persistence, or dashboard session branches.

## Task 4: simplify the editor

Files:

- Update `lua-aegis/app/(dashboard)/rewards/elements/invite_rewards_config.tsx`.
- Update related owner overview formatting where currency is displayed.
- Add focused UI and conversion tests.

Replace the two-tab setup with one compact required section and an Advanced settings disclosure. Show panel readiness without a selector. For Cash, show an ISO currency picker, reward per invite, and maximum total payout in major units. Put validation beside the fields and keep API errors as a fallback.

Use the existing HeroUI v3 wrappers, semantic variants, `onPress`, current theme tokens, and motion patterns. Do not add another component library or font.

## Task 5: verification and review

Run from `lua-aegis/`:

```bash
rm -f tsconfig.tsbuildinfo
npx tsc --noEmit -p tsconfig.json
npx vitest run test/<focused-files>
npm test
```

Then:

1. Run migration contract tests and inspect every changed SQL function.
2. Run the security review across OAuth state, cookies, authorization, currency conversion, and database functions.
3. Run CodeRabbit on the uncommitted diff when its CLI is installed and authenticated.
4. Simplify changed code manually because the requested `/simplify` skill is unavailable.
5. Fix all critical and warning findings and rerun focused tests and type-check.
6. Synchronize BRY-89 with exact evidence and remaining production work.

## Production checkpoint

Local completion does not authorize deployment. Before production:

1. Audit existing cash config, wallet, ledger, and payout rows.
2. Run `npm run db:backup` and confirm the snapshot exists.
3. Present the migration, VPS environment, restart, and live OAuth verification plan.
4. Wait for a new explicit approval.

## Acceptance evidence

- Project panel resolver tests.
- Cash major/minor conversion tests for zero-, two-, and three-decimal currencies.
- Currency immutability and historical stamping tests.
- OAuth tests proving the registered dashboard callback is used and no dashboard account mutation occurs.
- UI validation tests for panel readiness and positive cash budget.
- Passing package type-check and full test suite.
- Security review with no unresolved high-confidence findings.
- CodeRabbit result or an explicit unavailable/authentication note.
