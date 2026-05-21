# 01 — System Architecture

High-level view of every component in the lua-aegis ecosystem and how they talk to each other.

## Components

```mermaid
flowchart TB
  subgraph Clients
    Roblox[Roblox Game Client<br/><i>runs the Lua loader</i>]
    Browser[Web Browser<br/><i>dashboard user</i>]
    Discord[Discord Server<br/><i>bot commands</i>]
  end

  subgraph WebApp["lua-aegis/ (Next.js)"]
    direction TB
    Routes["app/api/* (App Router)"]
    Ctrl[controller/*]
    Auth[core/auth/key_resolver]
    DAL[core/database/dal/*]
    Loader[core/loader/patch_loader]
    Routes --> Ctrl
    Ctrl --> Auth
    Ctrl --> DAL
    Ctrl --> Loader
    Auth --> DAL
  end

  subgraph Bot["lua-aegis-bot/"]
    direction TB
    BotCmd[Discord commands]
    BotApi[integrations/api/aegis.api.ts]
    BotCmd --> BotApi
  end

  subgraph PG[(Supabase / PostgreSQL)]
    direction TB
    T1[(projects + scripts)]
    T2[(unused_keys)]
    T3[(users)]
    T4[(activity)]
    T5[(sessions)]
    T6[(analytics)]
    T7[(accounts + invite_codes)]
  end

  Roblox -- "Lua HTTPS" --> Routes
  Browser -- "fetch + cookies" --> Routes
  Discord --> BotCmd
  BotApi -- "REST + JWT" --> Routes
  DAL --> PG
```

## Request entrypoints

| Entrypoint | Purpose | Caller |
|---|---|---|
| `GET /api/v8/init/:uuid.lua?k=KEY` | Serve patched Lua loader source | Roblox loader bootstrap |
| `GET /api/v8/auth/init` | Validate key + HWID, create pre-auth session | Lua loader (step 1) |
| `GET /api/v8/auth/start/:session` | Finalize auth, derive CDN key, return script | Lua loader (step 2) |
| `POST /api/v8/heartbeat` | Keepalive (extends session TTL) | Lua loader (every 20 s while running) |
| `POST /api/v3/keys/generate` | Single-key generate | Discord bot |
| `POST /api/v3/keys/revoke` | Revoke a key (delete unused / ban claimed) | Discord bot |
| `POST /api/v3/keys/validate` | Stand-alone validate ping | Discord bot health check |
| `POST /api/v3/projects/:project_uuid/users/keys/mass_generate` | Bulk generate | Dashboard |
| `GET  /api/v3/projects/:project_uuid/users/keys/export` | Export keys file | Dashboard |
| `POST /api/v3/projects/:project_uuid/users/import` | Import keys | Dashboard |
| `POST /api/v3/projects/:project_uuid/users/compensate` | Add days to all keys | Dashboard |
| `*    /api/v3/projects/...` (CRUD) | Project + script management | Dashboard |
| `*    /api/v3/auth/discord/...` | Dashboard OAuth | Dashboard |

## Trust boundaries

- **Lua-loader endpoints (`/api/v8/*`, `/api/v3/keys/validate`)**: untrusted client. Use AK1 cipher, HWID hashing, nonce replay protection, IP-bucketed rate limits.
- **Dashboard endpoints (`/api/v3/projects/*`)**: authenticated via `__atmc__sess__` JWT cookie + project-ownership check.
- **Bot endpoints (`/api/v3/keys/{generate,revoke}`)**: authenticated via Bearer JWT minted by the bot.

## Storage at a glance

- All durable state lives in Supabase (PostgreSQL).
- Service-role key is used server-side; RLS policies are configured but service-role bypasses them.
- No Redis — rate limiter is in-process (`core/security/rateLimit.ts`).
- Session purge is a scheduled job (cron migration `014_sessions_purge_cron.sql`).
