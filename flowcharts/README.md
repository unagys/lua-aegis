# lua-aegis system flowcharts

This folder documents every major flow in the lua-aegis platform — the web/dashboard app, the Lua loader pipeline, and the Discord bot integration. All diagrams use Mermaid syntax (renders inline on GitHub).

## Contents

| File | What it documents |
|---|---|
| [01-architecture.md](01-architecture.md) | High-level system architecture: components, repos, data flow direction |
| [02-data-model.md](02-data-model.md) | Database schema (ER diagram) — projects, scripts, users, unused_keys, sessions, activity, analytics |
| [03-key-lifecycle.md](03-key-lifecycle.md) | Lifecycle of a license key: generate → unclaimed → first claim → active → ban/revoke |
| [04-lua-loader-auth.md](04-lua-loader-auth.md) | Lua loader pipeline: init serve → /auth/init → /auth/start → CDN-key delivery → script execution |
| [05-heartbeat-session.md](05-heartbeat-session.md) | Heartbeat keepalive + session TTL extension + auto-purge cron |
| [06-execution-flow.md](06-execution-flow.md) | Per-execution flow + 3-tier storage strategy (HOT/WARM/COLD) — keeps DB bounded under heavy exec load |
| [07-dashboard-flows.md](07-dashboard-flows.md) | Dashboard CRUD: project, script, user-manage (mass generate / import / export / compensate) |
| [08-discord-oauth.md](08-discord-oauth.md) | Discord OAuth → dashboard JWT session flow |
| [09-hwid-reset-ban.md](09-hwid-reset-ban.md) | HWID reset (admin-triggered) and ban / unban flows |

## Conventions

- Boxes labeled in `code` are concrete code symbols (controllers, DAL functions, table names).
- Solid arrows = synchronous request/response.
- Dashed arrows = fire-and-forget / async side-effects.
- `[table]` notation = database table.
- All timestamps stored as either `timestamptz` (PG native) or `bigint` unix seconds — diagrams note which.

## Where the code lives

| Layer | Path |
|---|---|
| Web/dashboard app | `lua-aegis/` |
| Discord bot | `lua-aegis-bot/` |
| Loader patcher / shared utils | `lua-aegis/core/` |
| API routes (Next.js App Router) | `lua-aegis/app/api/` |
| Controllers (request handlers) | `lua-aegis/controller/` |
| Database access layer | `lua-aegis/core/database/dal/` |
| SQL migrations | `lua-aegis/core/database/migrations/` |
