# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## AGENT COMPLIANCE — READ THIS FIRST

These instructions are **absolute law**. No exceptions, no improvisation.

- Match existing codebase patterns — do not invent new ones.
- Ask before introducing any pattern not already present.
- Ask before any destructive DB op. Never bypass the production guard.
- If ambiguous → ask first, do not execute.
- When GPT/Codex has independent, bounded workstreams, use available sub-agents when they are likely to reduce latency or improve verification. Give each sub-agent an explicit scope and file ownership, avoid overlapping edits, and consolidate all findings through the primary agent. Use sub-agents only when they materially help the task and stay within the available concurrency limit.

---

## Repository layout

Three sibling packages at the repo root. Most active work is in `lua-aegis/`.

| Package | Purpose |
|---|---|
| `lua-aegis/` | Next.js 15 + React 19 dashboard, REST API, loader infra (Supabase + `pg`). The "server". |
| `lua-aegis-bot/` | Discord bot (discord.js v14). Admin/management — invites, keys, panel setup. |
| `lua-aegis-user-bot/` | Discord bot (discord.js v14). Customer-facing — `/whitelist`, panel buttons, sessions. Talks to `lua-aegis` over HTTP via `@integrations/api/lua_aegis.api`. |

The root `package.json` describes a different product (`atomic_bot`) and is **not** the entry point for any work in this repo. Ignore the root `npm` scripts unless explicitly asked.

---

## Per-package commands

### `lua-aegis/` (Next.js)
```bash
npm run dev            # next dev --turbopack
npm run dev:ws         # custom server.ts — adds WebSocket on the same port (needed for /ws/* routes)
npm run build          # runs prebuild loader-safety guard, then next build
npm run start          # next start (no WS)
npm run start:ws       # custom server in prod (with WS)
npm run lint           # next lint
npm run type-check     # tsc --noEmit
npm run loader-safe    # CI guard: bails if loader.template.lua is in a known-bad state
npm run build-loader   # rebuild loader template artifact
npm run db:backup      # logical Supabase snapshot → /backups/snapshot_<ts>/ (uses SERVICE_ROLE_KEY)
```

### `lua-aegis-bot/` and `lua-aegis-user-bot/` (Discord bots)
```bash
npm run dev      # nodemon + ts-node + tsconfig-paths
npm run build    # tsc && tsc-alias
npm run start    # node -r module-alias/register dist/startup/index.js
```

Each bot is its own npm project — `cd` into the package before running.

---

## Path aliases

Each package has its **own** `tsconfig.json` paths. Always use aliases — never relative imports across folders.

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

---

## `lua-aegis/` architecture

### App Router layout
```
app/
├── (auth)/        — login flow
├── (dashboard)/   — authenticated UI (dashboard, scripts, users, keys, analytics, project, rewards, settings)
├── (marketing)/   — public landing
├── forbidden/     — styled 403 page for non-executor browser hits on /scripts/v4/loaders/*
├── scripts/v4/    — loader serve + static modules (/loaders/[id].lua, /req/luaegisinit.luau, /req/_ui.message.luau)
├── system/        — health + schedule
└── api/{v3,v4,v8,v9}/ — API route handlers — thin wrappers around controllers/
```

### Controller versions (`controller/`)
- **v3** — current REST API surface (bot-facing + dashboard-facing). `controller/v3/{accounts,analytics,auth,developers,discord,keys,me,projects,rewards,roblox,system}`.
- **v4** — loader-serve endpoint (`/scripts/v4/loaders/[id].lua`) + admin loader ops.
- **v8** — legacy script loader auth flow. **Deprecated** with `Deprecation: true` + `Sunset` header injected in `middleware.ts`. Sunset date in the middleware constant `__v8_sunset_iso`.
- **v9** — current loader auth flow (`auth_init` → `auth_start` → `heartbeat` → `script_serve`). All new loader work goes here.

Route handlers in `app/api/{v}/...` are **one-liner pass-throughs** that import the matching controller and call it. The controller owns the logic.

### Data layer
PostgreSQL via Supabase. Two access modes:
- **Supabase JS** (`get_supabase()` from `@core/database/supabase`) — used in DALs under `core/database/dal/{users,unused_keys,projects,sessions,accounts,...}.ts`. RLS bypassed via service role.
- **Raw `pg` Pool** — only where DAL needs SQL not expressible via supabase-js.

DAL functions take primitives and return typed rows (`user_row`, `project_row`, etc. from `@/models/db`). They throw on error — controllers `.catch(() => null/[])` when a missing row is non-fatal.

### API envelope (STRICT — canonical for all v3+ JSON responses)
Defined in `models/idx/response.models.ts`:
```ts
ok_response<T>(data: T)      → { success: true,  data, requestid }
msg_response(message)        → { success: true,  message, requestid }
err_response(error, code?)   → { success: false, error, code, requestid }
```

**Rules:**
- Every JSON controller emits exactly one of these. Never inline `{ success: true, ... }`.
- The wrapped `T` (or `data`) **must not** contain a `success` field — that would double-nest.
- Status codes are set on the `NextResponse`, not inside the body.
- Clients destructure `json.success` and `json.data` — NOT `json.data.success`.

### Auth & sessions
- Web dashboard: JWT in `__atmc__sess__` cookie (4 days), refresh in `__atmc__ref__` (30 days). `middleware.ts` enforces auth + CSRF (double-submit cookie via `__csrf_token__`) on mutating API methods.
- Bot endpoints: `Authorization: Bearer <api_key>` — middleware lets these through (no cookie, no CSRF) when the path matches `__bot_route_patterns`. **Update that allowlist whenever you add a bot endpoint** or it 401s before the route handler runs.
- Loader auth (v9): `ak1_encrypt` payload + nonce store + per-session ws_token. See `core/auth/`, `core/crypto/ak1`, `core/security/nonce_store`.

### Loader pipeline (`/scripts/v4/loaders/[id].lua`)
- Browsers (`Accept: text/html` with non-executor UA) are **rewritten** by middleware to `/forbidden` so the URL bar stays the same but the React 403 page renders.
- The gate is **browser-only**. `__loader_allowed_ua_patterns` (in `lib/constants.ts`) still exists and feeds `/api/executor-compability.lua`, but it is **not** wired into the loader-serve path — the executor allowlist was dropped in `bfb023bd` because it false-blocked real executors and broke paying customers.
- Any non-browser caller is served the loader, including `curl` and requests with no User-Agent. That is deliberate: executors and the Roblox client never send `Accept: text/html`, so a browser-only check cannot false-block them. The artifact is obfuscated and carries no secrets, and the real auth boundary is server-side (v9 envelope + nonce + per-session key), so downloading it grants nothing.
- `npm run loader-safe` (and the prebuild hook) bails if `loader.template.lua` has dev-mode artifacts or known-weak fallback secrets.

### WebSocket (`server.ts`)
Custom Node server hosts Next + a WebSocket on the same port. WS upgrade gated by `session.metadata.ws_token` from the `/start` payload. Standard `next dev`/`next start` work fine but won't accept WS upgrades — use `dev:ws`/`start:ws` for that path.

### Discord profile resolve
Discord usernames/avatars are JIT-fetched at loader `auth_init` time via `resolve_or_fetch_discord_profile()` in `controller/v3/discord/v3.discord_user.controller.ts`. Multi-layer cache: LRU 24h → DB users table → negative cache (1h tombstone) → Discord API with bot-token round-robin (auto-detected from `DISCORD_BOT_TOKEN` + `DISCORD_BOT_TOKEN_1..32`). Cloudflare ban shield activates at 5k 4xx/10min.

---

## Discord bot conventions (`lua-aegis-bot/`, `lua-aegis-user-bot/`)

These rules apply **only** to the two bot packages. The Next.js app does not use them.

### Component V2 (required)
Every reply uses `component.build_message(...)` from `@utils` (Component V2; `flags: 32768` auto-set):
```ts
await interaction.reply({
  ...component.build_message({
    components: [
      component.container({
        accent_color: component.accent.success,
        components  : [component.text('## Title\nBody')],
      }),
    ],
  }),
})
```
Never use plain `content`, legacy embeds, or unicode emojis. Discord custom emojis only: `<:name:id>`.

### `interaction.followUp` vs `channel.send`
For PUBLIC announcements after an ephemeral admin reply, use `interaction.channel.send(...)` (with the `'send' in __ch` type guard for `PartialGroupDMChannel`). Don't `followUp` — `followUp` ties the public message to the interaction's webhook lifecycle and can get nuked by `deleteReply`. See `whitelist/blacklist.commands.ts` for the canonical pattern.

### Error logging
Every `catch` calls `log_error(client, err as Error, "ContextName", { user_id, guild_id }).catch(() => {})` from `@utils`.

### lua-aegis API access
All HTTP calls to the dashboard go through `@integrations/api/lua_aegis.api` (barrel) → per-endpoint files under `integrations/api/<area>/<area>.<action>.ts`. Shared HTTP envelope handling in `_http.ts`. When adding a new endpoint, create the file + add `export *` to the barrel.

### Persistent state
Anything that should survive a bot restart must be DB-backed via the relevant manager under `src/shared/managers/`.

---

## Code style (cross-cutting — all packages)

- `snake_case` for identifiers, folder names, and filenames. Dot-suffix files by role: `feature.commands.ts`, `feature.controller.ts`, `feature.models.ts`.
- Vertical alignment within an import / declaration block — on `=`, `:`, and `from`. Prettier and import-organizers are intentionally disabled because they break this.
- Single-line comments only: `// - english comment - \\`. Bilingual (zh + en) acceptable for section headers. **Never** use separator-style comments like `// ────────`.
- Module-level constants use `__double_underscore` prefix: `const __max_import = 1000`.
- Console logs: `console.log("[ - TITLE - ] message")`.
- Function declarations: blank first line after `{`, blank last line before `}`.
- Function calls qualified with module name: `audit.audit_log(...)`, not bare `__audit_log(...)`.
- JSDoc required on every exported function: `@description`, `@param`, `@returns`.
- Avoid constant uppercase (no SCREAMING_CASE except for env-var names).

---

## User-facing copy is English-only

All product surfaces are English: API response strings (`message`, `error`, `title`), UI labels, toasts, announcement copy, error bodies. **No Indonesian** in user-visible text.

Exceptions:
- **Commit messages** must be casual Indonesian (bahasa gaul), simple and clear.
- Code comments may be bilingual or Indonesian — they're not user-visible.

---

## lua-aegis-specific conventions

### Cookie naming (STRICT)
All cookies set by `lua-aegis` are prefixed with `__atmc__`:

| Purpose | Cookie |
|---|---|
| JWT access session | `__atmc__sess__` |
| Refresh token | `__atmc__ref__` |
| CSRF double-submit | `__csrf_token__` |
| Discord access token | `__atmc___dc` |
| Discord user cache | `__atmc__dc-user` |

Never use plain `session`, `discord_user`, etc.

### Icons
All icons in `lua-aegis/` use `@solar-icons/react`. No inline SVGs, no Lucide.

### Loader UA allowlist
Single source of truth: `__loader_allowed_ua_patterns` in `lib/constants.ts`. Shared by `middleware.ts` (browser rewrite path) and `controller/v4/v4.loader_serve.controller.ts` (plain-text 403 path).

---

## Comments Rules
Comments jangan terlalu panjang. buat comments simple aja.

---

## Database safety

Before any destructive op (`DROP`, unscoped `DELETE`, `TRUNCATE`, column removal, bulk row mutation):

1. **Run `npm run db:backup`** in `lua-aegis/`. Confirm `backups/snapshot_<ts>/` exists.
2. **Wrap the function** with a production guard:
   ```ts
   if (process.env.NODE_ENV === "production") {
     throw new Error("destructive db op blocked in production — run manually with explicit confirmation")
   }
   ```
3. Use additive migrations — add new column with default, backfill, leave the drop for a separate deployment (commented out until verified).

Never generate migration code without first reminding the user to back up.

---

## Linear execution ledger (mandatory)

Linear is the authoritative source of truth for every non-trivial task. Local plans, Notion pages, reports, and chat updates may explain the work, but they must not contradict Linear.

- Before changing code, find the relevant Linear issue or create one in the correct team and project. Read its scope, status, relations, and latest summary before proceeding.
- Use `Todo` for accepted work that has not started, `In Progress` while implementation or verification is active, `In Review` while acceptance is pending, and the team's completed state (currently `Done`) only after the stated scope and required gates pass.
- Use `Paused` when the workspace provides that state. If it does not, keep the nearest accurate non-completed state and begin the latest summary with `PAUSED -`, followed by the blocker, owner, resume condition, and next action.
- When implementation is complete but release or deployment is blocked by an external dependency, close the implementation issue and create a related `Todo` or paused release issue. Do not keep completed engineering work open, and do not mark the blocked release as complete.
- After every material checkpoint, update Linear with a concise Summary covering: completed work, current evidence, blockers, remaining To Do items, and the exact next action.
- Before a final response, synchronize the issue state, Summary, acceptance evidence, relevant links, and follow-up relations. A task must not be reported as Completed anywhere else until Linear reflects that result.
- Never put secrets, raw keys, tokens, credentials, or sensitive fixture values in Linear. Refer to sanitized evidence or repository paths instead.
- If Linear is unavailable, say so explicitly and do not invent issue IDs or statuses. Work may continue when safe, but it cannot be marked Completed until the Linear record is backfilled.

---

## Pre-completion checklist

- [ ] `npx tsc --noEmit -p tsconfig.json` passes inside the package(s) touched. Delete `tsconfig.tsbuildinfo` first if you changed types — the incremental cache can hide breakage.
- [ ] All v3+ JSON responses go through `ok_response` / `msg_response` / `err_response`. No inline `{ success: true, ... }` and no `success` field inside the wrapped data.
- [ ] If you added a bot endpoint: `__bot_route_patterns` in `middleware.ts` includes the new path.
- [ ] If you changed loader template or its safety guard: `npm run loader-safe` still passes.
- [ ] If a DB schema was changed: backup reminder in the response + production guard on the function.
- [ ] All `catch` blocks in bot code call `log_error` from `@utils`.
- [ ] All bot replies use Component V2 (`component.build_message`).
- [ ] No `.cache` access on Discord guild/role/member objects in `lua-aegis-bot` / `lua-aegis-user-bot` — use `.fetch()`. The bots run with the default cache, but stay disciplined: cache contents are not guaranteed.
- [ ] All imports use path aliases — no `../../`.
- [ ] User-visible copy is English. Commit message is casual Indonesian.
- [ ] No separator-style comments (`────`).
- [ ] Linear issue status, Summary, evidence, blockers, and remaining To Do items match the final report.

---

## Skills

### Always run — no need to ask

**On every code change:**
- `/simplify`
- `/security-review`
- `/code-review`

**On any text / prose (copy, docs, announcements):**
- `/humanizer`

### Pick by task — invoke proactively, don't wait to be asked

| Task | Skill |
|---|---|
| Planning a feature / new functionality, before coding | `/brainstorming` |
| Calling or designing the dashboard REST API (`/api/v3`) | `/lua-aegis-api` |
| Roblox loader / `.luau` executor work (`loader.template.lua`) | `/potassium` |
| Building UI — components, pages, layouts | `/frontend-design`, `/heroui-react` |
| UI/UX design — style, color, typography, spacing | `/ui-ux-pro-max`, `/high-end-visual-design` |
| React / Next.js performance — slow, laggy, bundle size | `/vercel-react-best-practices`, `/optimize` |
| Auditing UI for accessibility / web guidelines | `/web-design-guidelines` |
| Reviewing a pull request | `/review` |

Other niche skills — use when the task fits: `claude-api` (Anthropic SDK), `xlsx` / `pdf` / `docx` / `pptx` (file deliverables), `figma-*` (Figma), `update-config` (settings.json / hooks), `schedule` / `loop` (recurring tasks).

---

## Planning Mode

When in planning mode, write the plan document (the planning `.md`) in **Indonesian (bahasa)** — not English. The plan is communication to the user; only product-facing copy stays English (see "User-facing copy is English-only").

---

## Memory

**Always save to memory.** Persist decisions, preferences, conventions, and project facts to memory proactively — without being asked — so they carry across sessions. When in doubt, save it. Don't duplicate what's already in this CLAUDE.md.

### Durable project facts

- The project VPS is `srv1690506.hstgr.cloud` (`2a02:4780:5e:30dd::1`). Treat it as the intended remote origin for VPS-hosted integration and obfuscation paths; do not substitute a localhost development server unless the user explicitly asks.
- A Roblox kick reported as `HWID mismatch` is an executor/device binding mismatch. Diagnose and report it separately from transport instability or generic `Connection lost` failures.
