# 08 — Discord OAuth (Dashboard Login)

How a user signs into the dashboard. Discord is the only identity provider; no email/password.

## Sequence

```mermaid
sequenceDiagram
  autonumber
  participant U as Browser
  participant App as Next.js
  participant Auth as /api/v3/auth/discord
  participant CB as /api/v3/auth/discord/callback
  participant DC as Discord OAuth
  participant DB as Supabase

  U->>App: click "Sign in with Discord"
  App->>Auth: GET /api/v3/auth/discord
  Auth->>Auth: generate random `state` (csrf)
  Auth-->>U: 302 to https://discord.com/oauth2/authorize?<br/>client_id=…&redirect_uri=callback&scope=identify+email&state=…
  Auth-->>U: Set-Cookie: __atmc__oauth_state=…<br/>(5 min TTL)

  U->>DC: log in + authorize
  DC-->>U: 302 to callback?code=…&state=…

  U->>CB: GET /api/v3/auth/discord/callback?code=…&state=…
  CB->>CB: verify __atmc__oauth_state == state
  CB->>DC: POST /oauth2/token (code → access_token)
  DC-->>CB: { access_token, refresh_token, expires_in }
  CB->>DC: GET /users/@me (with Bearer)
  DC-->>CB: { id, username, avatar, email }

  CB->>DB: accounts.account_by_discord_id(id)
  alt new account
    CB->>DB: account_insert + invite_code_consume
    Note over CB: invite codes gate signups today
  end

  CB->>CB: mint JWT { sub: account.id, exp: now+15min }
  CB-->>U: Set-Cookie: __atmc__sess__=jwt;<br/>HttpOnly; Secure; SameSite=Lax
  CB-->>U: 302 to /dashboard
```

## Cookies the app sets

| Name | Purpose | Properties |
|---|---|---|
| `__atmc__sess__` | dashboard session JWT | HttpOnly, Secure, SameSite=Lax, 15 min sliding |
| `__atmc__oauth_state` | CSRF state for OAuth round-trip | HttpOnly, 5 min TTL |
| `__atmc___dc` | Discord access_token (cached for avatar refresh) | HttpOnly |
| `__atmc__dc-user` | cached Discord user JSON | HttpOnly |

Cookie naming convention is enforced project-wide: every cookie set by lua-aegis MUST start with `__atmc__` (CLAUDE.md mandate).

## Routes (App Router)

```
app/api/v3/auth/discord/route.ts          → handle_discord_login
app/api/v3/auth/discord/callback/route.ts → handle_discord_callback
app/api/v3/auth/sign_in/route.ts          → wrapper for legacy redirect
app/api/v3/auth/sign_up/route.ts          → first-account flow with invite_code consume
```

## JWT shape

```json
{
  "sub": "uuid-of-accounts.id",
  "iat": 1714000000,
  "exp": 1714000900,
  "discord_id": "123456789012345678"
}
```

Signed with `JWT_SECRET` env. `verify_session(req)` in every authenticated controller pulls the cookie, calls `jose.jwtVerify`, and returns `payload.sub` (the `accounts.id` UUID — used as `owner_id` for project queries).

## Logout

`POST /api/v3/auth/logout`:
- Clears `__atmc__sess__` (`Set-Cookie: ... Max-Age=0`).
- Optionally revokes Discord access_token via `POST https://discord.com/api/oauth2/token/revoke`.

## Middleware

`middleware.ts` runs on every non-public path:
- `/login`, `/api/v3/auth`, `/api/v3/execute`, `/api/v3/keys/validate`, `/scripts/v4/*` → public, pass through
- everything else → require valid `__atmc__sess__` JWT, else `302 → /login`
