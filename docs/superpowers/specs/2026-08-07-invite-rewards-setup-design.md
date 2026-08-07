# Invite Rewards setup simplification design

## Problem

Invite Rewards asks owners to understand Discord plumbing that the project already knows. The selected project may already have a working panel, but the public invite flow still looks for the target in legacy `bot_guild_configs` fields. The editor also exposes a manual invite channel ID. This makes setup feel disconnected from the panel that actually runs the project.

Cash rewards have a separate usability problem. The editor calls the unit `cash`, asks for minor units, and starts with a zero budget. The API then rejects that default with `A positive budget cap is required for cash rewards`. Owners cannot choose IDR or another real currency, and the validation arrives too late.

The public invite page also constructs its own Discord callback URL. The VPS already has the OAuth client used by the Lua Aegis dashboard login, but Discord only accepts registered redirect URIs. Sending the same OAuth client through a second callback produces the `Invalid OAuth2 redirect_uri` page shown by Discord.

## Goals

- Derive the Invite Rewards Discord target from the panel already bound to the selected project.
- Remove server selection and manual invite-channel setup from the normal Invite Rewards flow.
- Support every ISO currency available to the runtime, with IDR selected for new cash configurations.
- Present cash values in normal currency units while preserving integer minor units in storage.
- Keep the positive total-payout limit as an owner safety control, but validate it before submission.
- Reuse the dashboard Discord OAuth client and its registered callback without creating or switching a dashboard account.
- Preserve the meaning of historical wallet, ledger, and payout amounts when a cash currency changes.

## Non-goals

- Invite Rewards will not install the Discord bot or create a project panel.
- The editor will not add a server picker or a raw channel-ID fallback.
- This change will not automate cash settlement or add a payment provider.
- It will not remove the existing budget, maturation, anti-farm, or payout safeguards.
- Legacy Discord columns will remain in the database. Removing them needs a separate migration after usage is verified.
- This change will not redesign the Discord panel creation command.

## Existing behavior

The dashboard config is stored once per project in `invite_reward_configs`. The public link handler currently resolves a target through `bot_guild_configs.project_uuid` and `bot_guild_configs.panel_channel_id`. The current panel system stores its real project, guild, and channel relationship in `bot_guild_panels`, so the resolver can miss a valid modern panel.

Cash is represented internally by `reward_type = 'cash'` and `reward_currency = 'cash'`. Rate, budget, wallet balance, ledger entries, and payouts are integers. The UI describes those integers as minor units but does not store an ISO code. A config cannot distinguish IDR from USD, and historical rows have no way to retain the currency selected when they were created.

The dashboard login callback is pinned to `${env.api_url}/api/v3/auth/by-discord`. Invite Rewards instead uses `/api/v3/invites/oauth/callback` on the app host. Both read the same `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET`, but Discord validates the complete callback URI, not only the client ID.

## Approved design

### Project panel resolution

Add one shared data-layer resolver for an Invite Rewards target. It will query `bot_guild_panels` by `project_uuid`, require a non-empty guild and channel, and use the most recently updated matching panel. Ordering will include a stable ID tiebreaker.

The owner config response will include a small target status derived from this resolver. The UI only needs to say whether the selected project has a ready panel. It will not expose or submit a server choice.

The same resolver will drive public invite creation. `invite_channel_id` will no longer override the target, and the editor will stop sending it. The database column stays untouched for compatibility. If no current panel exists, the owner may save a disabled draft, but enabling Invite Rewards will return a specific `PROJECT_PANEL_REQUIRED` validation error. The editor will show that condition beside the enable control with a link to the existing panel setup instructions.

Existing personal invite links remain stable. The resolver is consulted only when a member needs a new link. This avoids deleting working Discord invites or rewriting attribution history.

### Simpler editor

The modal will open on one setup surface instead of splitting required fields between Overview and Settings tabs. The main form contains:

- Project panel status.
- Enable Invite Rewards.
- Reward type and reward per invite.
- Per-inviter cap.
- Cash currency and maximum total payout when Cash is selected.
- Qualification mode, defaulting to `On key redeem`.

Maturation, payout controls, minimum account age, role configuration, and rules remain available under Advanced settings. Fields only appear when the selected reward type uses them. The raw invite channel field is removed.

Cash validation runs in the form before the request. Reward per invite and maximum total payout must both be positive. The total payout must be at least one reward. The API repeats the same checks because client validation is not a security boundary. Errors are attached to their fields instead of appearing only as a generic toast.

### ISO currency support

Add a shared currency helper that obtains the runtime's supported ISO codes through `Intl.supportedValuesOf('currency')` and labels them with `Intl.DisplayNames`. A checked-in fallback list keeps the picker usable in runtimes that do not implement `supportedValuesOf`. IDR appears first and is the default for a new cash draft.

The helper will also read each currency's supported fraction digits through `Intl.NumberFormat(...).resolvedOptions()`. UI inputs use major units, such as `10000` IDR or `5.50` USD. Conversion to integer minor units happens before the API request. Conversion rejects excess precision and values that exceed the current database and API bounds; it does not round silently.

The existing `reward_currency` field remains the internal wallet kind (`points` or `cash`). An additive migration introduces the real ISO code:

- `invite_reward_configs.cash_currency_code`, default `IDR`.
- `invite_wallets.currency_code`, nullable for points.
- `invite_wallet_ledger.currency_code`, nullable for points.
- `invite_payouts.currency_code`, nullable for points.

The qualification and payout database functions stamp the current cash currency code into every new wallet, ledger, and payout row. Existing cash rows receive the migration's documented IDR backfill; the production audit must count and inspect existing cash rows before that backfill is applied. If existing rows were created with another intended currency, the migration plan must stop and use an explicit per-project mapping instead.

Once a project has distributed cash, the API rejects a currency change. Owners must settle or create a new program rather than relabeling an existing balance. Points and non-cash reward types do not use `cash_currency_code`.

### Reuse the dashboard Discord OAuth callback

Invite Rewards will use the OAuth client already configured on the VPS through `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET`. It will not introduce a second client or use the user-bot application.

Add an `invite` purpose to the existing dashboard OAuth entry point. The invite start route will validate the opaque invite token, then begin OAuth on the API host with the same registered callback as login:

`https://api.luaegis.net/api/v3/auth/by-discord`

The state cookie and callback stay on the API host. State carries a nonce-bound invite purpose and opaque invite token. The callback verifies the nonce, reloads the enabled invite config, exchanges the code with the same redirect URI, and reads the Discord identity.

The invite branch does not call account lookup, account creation, account linking, token persistence, or dashboard session minting. It creates only the short-lived Invite Rewards visitor cookie, scoped to `.luaegis.net` in production, then redirects to the validated `/invite/<slug>` page on `env.app_url`.

Normal login and Discord account-connect branches keep their current scopes and behavior. The invite branch requests only `identify`. The old `/api/v3/invites/oauth/callback` route may remain as a compatibility redirect, but it will no longer be sent to Discord and must not accept an unverified identity payload.

### Error handling

The owner editor distinguishes these states:

- No project panel: Invite Rewards stays disabled and shows the panel requirement.
- Invalid cash value: the relevant field shows the error before Save.
- Existing cash history: currency is locked with an explanation.
- API or Discord failure: the current config stays on screen and the UI shows a retryable error.

The public page converts canceled, expired, mismatched, or failed OAuth attempts into a safe redirect back to the invite page with a generic sign-in error. It never includes Discord error bodies, authorization codes, tokens, or state values in the URL or logs.

### Database and rollout safety

The migration is additive. It adds columns and updates database functions in a new migration file; it does not edit migration 125, 126, or 131. Before any production migration, run `npm run db:backup` in `lua-aegis/` and confirm the snapshot directory exists.

The production rollout will be split into explicit checkpoints:

1. Audit existing cash configs, wallets, ledger rows, and payouts by project without exposing customer data.
2. Back up the production database.
3. Apply and verify the additive migration.
4. Deploy the API and frontend changes.
5. Exercise dashboard login and Invite Rewards OAuth independently.
6. Create a personal invite through a project panel and verify attribution remains tied to that project.

Production environment changes, database migration, and service restart require a separate explicit approval after local verification. The implementation phase may prepare code and migration files without applying them to production.

## Testing

Focused tests will cover:

- A modern `bot_guild_panels` row resolves the project target even when legacy guild fields are empty.
- The newest matching panel wins deterministically.
- A missing panel prevents enabling but still allows a disabled draft to save.
- The config endpoint ignores a submitted invite-channel override.
- All generated currency choices are valid ISO codes, with IDR first.
- Zero-, two-, and three-decimal currencies convert without floating-point rounding.
- Cash rate and total payout validation return stable API codes.
- Currency cannot change after cash distribution.
- New wallet, ledger, and payout rows retain their ISO code.
- Invite OAuth sends Discord the existing dashboard callback URI.
- Invite OAuth never creates, switches, or links a dashboard account.
- Login and account-connect OAuth behavior remains unchanged.
- Invalid state, canceled consent, and Discord failures return safely to the invite page.

Run the `lua-aegis` type check and relevant Vitest suites after removing `tsconfig.tsbuildinfo` if types changed. Run migration contract tests when SQL functions change. The final diff must pass the repository's simplify, security review, and code review gates.

## Acceptance criteria

- An owner with a panel for the selected project can enable Invite Rewards without choosing a server or entering a channel ID.
- A project without a panel receives a clear setup requirement and cannot enable the program.
- Cash rewards support the runtime's complete ISO currency list and default new configurations to IDR.
- Cash values are entered and displayed in normal currency units.
- The API never accepts a cash program with a zero or undersized total payout.
- Historical cash balances and payouts keep the ISO code they were created with.
- Invite Rewards uses the same Discord OAuth client and registered callback as Lua Aegis login.
- Invite OAuth identifies the visitor without creating or changing a dashboard account.
- The Discord `Invalid OAuth2 redirect_uri` page no longer appears in the Invite Rewards flow.
