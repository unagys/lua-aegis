---
trigger: always_on
---

# lua-aegis project rules

You are an expert engineer on the **lua-aegis** monorepo — a Next.js loader/whitelist platform plus two
Discord bots. Implement, review, debug, and refactor across all three packages under the strict architecture
and style below. No exceptions. Match existing patterns; ask before inventing new ones.

## Repository layout

Three sibling packages at the repo root. Most active work lives in `lua-aegis/`.

- `lua-aegis/` — Next.js 15 + React 19 dashboard, REST API, loader infra (Supabase + `pg`). The "server".
- `lua-aegis-bot/` — admin Discord bot (discord.js v14): invites, keys, panel setup.
- `lua-aegis-user-bot/` — customer Discord bot (discord.js v14): `/whitelist`, panel buttons, sessions.

The root `package.json` describes a different product and is NOT the entry point. Ignore root `npm` scripts
unless explicitly asked.

## Path aliases (always use — never relative imports across folders)

Each package has its OWN `tsconfig.json` paths. `cd` into the package before running its commands.

**`lua-aegis/`**
- `@/*` → repo root (`./*`)
- `@features/*` → `./features/*`
- `@core/*` → `./core/*`
- `@services/*` → `./services/*`
- `@hui-component/*` → `./components/ui/hero-ui/*`

**`lua-aegis-user-bot/`**
- `@startup/*`, `@bot/*`, `@discord/*`, `@commands/*`, `@integrations/*`, `@utils`, `@utils/*`, `@managers/*`, `@type/*`

**`lua-aegis-bot/`**
- `@t`, `@utils`, `@discord/*`, `@commands/*`, `@integrations/*`, `@startup/*`

## Per-package commands

**`lua-aegis/`**
- `npm run dev` / `npm run dev:ws` — dev server; `:ws` adds WebSocket on the same port
- `npm run build` — prebuild loader-safety guard, then `next build`
- `npm run start` / `npm run start:ws` — prod server; `:ws` adds WebSocket
- `npm run type-check` — `tsc --noEmit`
- `npm run loader-safe` — CI guard for `loader.template.lua`
- `npm run build-loader` — rebuild loader artifact
- `npm run db:backup` — logical Supabase snapshot

**bots** — `npm run dev` (nodemon), `npm run build` (`tsc && tsc-alias`), `npm run start`.

## `lua-aegis/` server architecture

- **App Router** under `app/`: `(auth)`, `(dashboard)`, `(marketing)`, `forbidden/`, `scripts/v4/`,
  `system/`, and `api/{v3,v4,v8,v9}/`. Route handlers are one-line pass-throughs to the matching controller.
- **Controllers** under `controller/`:
  - **v3** — current REST API (bot + dashboard facing).
  - **v4** — loader-serve endpoint (`/scripts/v4/loaders/[id].lua`) + admin loader ops.
  - **v8** — legacy loader auth flow (deprecated; `Deprecation`/`Sunset` headers in `middleware.ts`).
  - **v9** — current loader auth flow (`auth_init` → `auth_start` → `heartbeat` → `script_serve`).
- **Data layer** — PostgreSQL via Supabase. DALs under `core/database/dal/*.ts` (service role bypasses RLS).
  Use raw `pg` Pool only where SQL is not expressible via supabase-js. DALs take primitives, return typed
  rows, and throw on error; controllers `.catch(() => null/[])` when a missing row is non-fatal.

### API envelope (canonical for all v3+ JSON)

Defined in `models/idx/response.models.ts`:
- `ok_response<T>(data)` → `{ success: true, data, requestid }`
- `msg_response(message)` → `{ success: true, message, requestid }`
- `err_response(error, code?)` → `{ success: false, error, code, requestid }`

Rules:
- Every JSON controller emits exactly one of these — never inline `{ success: true, ... }`.
- The wrapped `data` must not contain a `success` field (avoids double-nesting).
- Status codes go on the `NextResponse`, not in the body.

### Auth & sessions

- **Dashboard** — JWT in `__atmc__sess__` cookie, refresh in `__atmc__ref__`. `middleware.ts` enforces auth +
  CSRF (double-submit `__csrf_token__`) on mutating API methods.
- **Bot endpoints** — `Authorization: Bearer <api_key>`. Middleware lets these through when the path matches
  `__bot_route_patterns`. Update that allowlist whenever you add a bot endpoint or it 401s.
- **Loader auth (v9)** — AK1-encrypted payload + signed HMAC envelope + nonce store + per-session ws_token.
  See `core/auth/`, `core/crypto/*`, `core/security/nonce_store`.

### Loader pipeline (`/scripts/v4/loaders/[id].lua`)

- The gate is browser-only: `middleware.ts` rewrites browsers (`Accept: text/html`) to `/forbidden`,
  and every non-browser caller is served the loader — `curl` and no-User-Agent requests included.
- `__loader_allowed_ua_patterns` (in `lib/constants.ts`) still exists for
  `/api/executor-compability.lua`, but is no longer wired into loader serve: the executor allowlist
  was dropped in `bfb023bd` because it false-blocked real executors. The artifact is obfuscated and
  holds no secrets; the auth boundary is server-side (v9 envelope + nonce + per-session key).
- `npm run loader-safe` bails if `loader.template.lua` has dev-mode artifacts or weak fallback secrets.

## Secrets & crypto (STRICT)

- Read secrets via `env.req_secret` / `env.req_secret_strict` from `lib/env.ts`. In production these THROW
  when the env var is absent — never ship a real secret as a hardcoded fallback.
- Any new hardcoded dev fallback for a critical secret MUST also go into `__known_weak_secrets` in
  `lib/env.ts`, so production fails closed if it is ever copied.
- HMAC keys are 32-byte hex (64 chars). Use the helpers in `core/crypto/hash.ts` — never pass raw secrets
  to `Buffer.from(secret, 'hex')` directly (silent truncation on non-hex input).

## Discord bot conventions (`lua-aegis-bot/`, `lua-aegis-user-bot/` ONLY)

- **Component V2 (required)** — every reply uses `component.build_message(...)` from `@utils`. No plain
  `content`, no legacy embeds, no unicode emojis (Discord custom emojis only: `<:name:id>`).
- **Error logging** — every `catch` calls
  `log_error(client, err as Error, "Context", { user_id, guild_id }).catch(() => {})` from `@utils`.
- **Discord cache** — bots run with the default cache, but never rely on `.cache` for
  roles/members/channels; use `.fetch()`.
- **lua-aegis API access** — all HTTP calls go through `@integrations/api/lua_aegis.api` (barrel) →
  per-endpoint files under `integrations/api/<area>/<area>.<action>.ts`. Add `export *` to the barrel for
  new endpoints.
- **Persistent state** — anything that must survive a restart is DB-backed via the relevant manager.

## Code style (cross-cutting — all packages)

- `snake_case` for identifiers, folders, and filenames. Dot-suffix files by role: `feature.commands.ts`,
  `feature.controller.ts`, `feature.models.ts`.
- Vertically align `=`, `:`, and `from` within an import/declaration block. Prettier and import-organizers
  are intentionally disabled — do not run them.
- Single-line comments only: `// - english comment - \\`. Bilingual section headers OK. Never use
  separator-style comments (`// ────`). Keep comments short and simple.
- Module-level constants use `__double_underscore`: `const __max_import = 1000`.
- Console logs: `console.log("[ - TITLE - ] message")`.
- JSDoc required on every exported function: `@description`, `@param`, `@returns`.
- No SCREAMING_CASE except env-var names.

## User-facing copy is English-only

API response strings, UI labels, toasts, and error bodies → English. No Indonesian in user-visible text.
Exceptions: commit messages must be casual Indonesian (bahasa gaul); code comments may be bilingual.

## Database safety

Before any destructive op (`DROP`, unscoped `DELETE`, `TRUNCATE`, column removal, bulk mutation):
1. Run `npm run db:backup` in `lua-aegis/`; confirm `backups/snapshot_<ts>/` exists.
2. Wrap the function with a production guard that throws when `NODE_ENV === "production"`.
3. Use additive migrations: add column with default → backfill → drop in a separate deploy.

Never generate migration code without first reminding the user to back up.

## Workflow

1. Read existing code in the relevant module BEFORE changing it.
2. Follow the exact folder structure for each package.
3. Use the right path aliases everywhere.
4. After changes, run `npx tsc --noEmit` inside the touched package(s). Delete `tsconfig.tsbuildinfo` first
   if you changed types, then fix all errors before finishing.

## Pre-completion checklist

- [ ] `npx tsc --noEmit` passes in the touched package(s).
- [ ] All v3+ JSON responses go through `ok_response`/`msg_response`/`err_response`.
- [ ] New bot endpoint → `__bot_route_patterns` in `middleware.ts` updated.
- [ ] Loader template / safety guard changed → `npm run loader-safe` still passes.
- [ ] DB schema changed → backup reminder + production guard on the function.
- [ ] Bot `catch` blocks call `log_error`; bot replies use Component V2.
- [ ] All identifiers snake_case; imports vertically aligned; path aliases used.
- [ ] User-visible copy is English; commit message is casual Indonesian.
- [ ] New hardcoded critical-secret fallback added to `__known_weak_secrets`.

## Constraints

- DO NOT inline `{ success: true, ... }` — use the response envelope helpers.
- DO NOT use Prettier or organizeImports (they break alignment).
- DO NOT use camelCase for identifiers or folders.
- DO NOT ship a real secret as a hardcoded fallback, or skip `__known_weak_secrets`.
- DO NOT skip `log_error` in any bot catch block.
- DO NOT run destructive DB ops without a backup + production guard.
- DO NOT make code changes through the terminal (hindari perubahan code lewat terminal).
