# Discord OAuth Detection + Manage Server Page — Design

**Status:** Draft, awaiting user review
**Date:** 2026-05-23
**Scope:** lua-aegis dashboard (`/integrations/discord` flow)

---

## Context

### Problem

Saat ini binding bot ke server pakai `/login <api_key>` command di Discord. Steps:

1. User klik "Add to Discord" → install bot ke guild
2. User pindah ke Discord → run `/login <api_key>` di channel
3. Bot validate key → write `bot_guild_configs` row → muncul di dashboard

Step 2 friction-y: user harus copy api_key, switch context ke Discord, jalanin command. Tiap server baru = ulang flow.

Plus, "Manage" button di dashboard saat ini cuma keluar toast "coming next release" — gak ada functionality real per-server.

### Goal

1. **Eliminate `/login` step.** Setelah user install bot via "Add to Discord", dashboard auto-detect server via Discord OAuth (scope `guilds`) dan auto-bind ke account.
2. **Real Manage page** (slide-over, bukan modal). Per-server config: linked projects, moderation logs, bot per-guild appearance (Max plan).
3. **Invite URL**: standard Discord OAuth install URL, built client-side dengan `bot_application_id` dari response. (Subdomain custom canceled — pakai `https://discord.com/oauth2/authorize?...` langsung.)

### User-facing flow

```
1. User signs in to dashboard (Discord OAuth, scope: identify email guilds)
2. Opens /integrations/discord
3. Dashboard scans user's guilds, intersects w/ bot's guilds → shared servers
4. For each shared server (user has admin) not yet bound → auto-bind to account
5. List shows all bound servers + "Add to Discord" CTA for new ones
6. Click Manage on a row → slides over to /integrations/discord/[guild_id]
7. Configure linked projects (display), utility (mod logs), bot appearance (max plan)
8. Save changes button at bottom-right
9. Logout button (danger zone) unbinds the server
```

---

## Architecture Overview

```
┌─────────────────┐     OAuth+code     ┌─────────────────────┐
│  User browser   │ ─────────────────→ │  Discord OAuth      │
└─────────────────┘ ←───────────────── └─────────────────────┘
        │                code → token
        │
        ▼
┌────────────────────────────────────────────────────────────┐
│  lua-aegis dashboard                                        │
│  ┌──────────────────────────┐  ┌──────────────────────┐    │
│  │ /api/v3/auth/by-discord  │  │ /api/v3/integrations │    │
│  │  ↳ scope: ...guilds      │  │       /discord/...   │    │
│  │  ↳ store access+refresh  │  │  ↳ detect via OAuth  │    │
│  │      → user_discord_     │  │  ↳ auto-bind in DB   │    │
│  │        tokens            │  │  ↳ manage endpoints  │    │
│  └──────────────────────────┘  └──────────────────────┘    │
└────────────────────────────────────────────────────────────┘
        │                              │
        ▼                              ▼
┌──────────────────┐         ┌──────────────────────────┐
│ Discord User API │         │ Discord Bot API          │
│ GET users/@me/   │         │ GET users/@me/guilds     │
│   guilds         │         │ PATCH guilds/{id}/       │
│ (user token)     │         │   members/@me            │
│                  │         │ (bot token, per-guild    │
│                  │         │  avatar/banner/nick)     │
└──────────────────┘         └──────────────────────────┘
```

---

## OAuth Detection Flow

### Sign-in scope extension

File: `lua-aegis/controller/v3/auth/v3.auth_by_discord.controller.ts:19`

```ts
const __discord_scope = 'identify email guilds'    // was: 'identify email'
```

### Token storage

Existing OAuth flow discards the access_token after fetching user profile. We must persist tokens to enable later guild-listing.

**New table:** `user_discord_tokens`

```sql
CREATE TABLE user_discord_tokens (
  account_id          uuid        PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  access_token_enc    text        NOT NULL,             -- AES-256-GCM (key from BOT_API_KEY_SECRET or new secret)
  refresh_token_enc   text        NOT NULL,
  expires_at          timestamptz NOT NULL,
  scope               text        NOT NULL,             -- canonical scope string at grant time
  updated_at          timestamptz NOT NULL DEFAULT now()
);
```

DAL: `core/database/dal/user_discord_tokens.ts` — get/upsert/delete by account_id.

Encryption: reuse pattern + key dari `core/security/api_key_cipher.ts` — pakai env var `BOT_API_KEY_SECRET` yang udah ada. Ga perlu nambah env var baru. (Catatan: ini BUKAN bot token Discord — `BOT_API_KEY_SECRET` itu cuma random string yang dipake AES-256-GCM buat enkripsi data sensitif di DB. Sama secret-nya, beda use case: tadinya buat enkripsi API key customer di `bot_guild_configs`, sekarang juga buat enkripsi token OAuth user.)

### Token refresh

Discord access_token lifetime: ~7 days. Refresh_token doesn't expire.

Helper: `core/integrations/discord_user_token.ts`
- `get_valid_token(account_id) → { access_token } | null`
- Checks `expires_at`. If expired or near expiry (<5 min buffer), calls Discord refresh endpoint, updates DB, returns fresh token.
- Returns null if refresh fails (user revoked) — dashboard should prompt re-sign-in.

### Existing sessions (no `guilds` scope)

When detection runs for an account with no row in `user_discord_tokens`:

1. Return 412 PRECONDITION_REQUIRED with `code: 'OAUTH_REGRANT_REQUIRED'`
2. Frontend shows banner: "Sign in again to grant access to your Discord servers" with a "Sign in again" button
3. Click → sign-out + sign-in (with extended scope) → token saved on callback

---

## Detection Logic

### Algorithm

```
1. Call GET https://discord.com/api/v10/users/@me/guilds (user token)
   - Returns up to 200 guilds (no pagination needed for v0)
   - Each: { id, name, icon, owner, permissions }
2. Filter: keep only guilds where (permissions & MANAGE_GUILD) != 0  -- i.e., user is admin
3. Call GET /users/@me/guilds (bot token) for the bot
   - Returns bot's joined guilds (up to 200 per page; paginate via ?after= cursor up to MAX 10 pages = 2000 guilds total)
   - Cache result for 5 minutes (LRU)
4. Intersect: shared = filter user.guilds where guild.id ∈ bot.guilds
5. For each shared guild:
   - Lookup bot_guild_configs by guild_id
   - If not found OR account_id is null:
       → auto-bind: INSERT bot_guild_configs row with this account_id (no /login needed)
   - If found AND account_id == this user: noop (already bound)
   - If found AND account_id != this user: tag as 'conflict' (UI shows read-only "Bound to another account")
6. Return: { guilds: [{ guild_id, guild_name, guild_icon, status: 'bound'|'conflict', linked_projects_count, ... }] }
```

### Endpoint shape

`GET /api/v3/integrations/discord/bots` (refactor existing)

Response data:
```json
{
  "bot_application_id": "1500834291129651200",
  "guilds": [
    {
      "guild_id"        : "...",
      "guild_name"      : "...",
      "guild_icon_url"  : "...",
      "status"          : "bound" | "conflict",
      "connected_at"    : "...",
      "linked_projects" : 2,
      "panel_set"       : true,
      "member_count"    : 512
    }
  ],
  "regrant_required": false                                 // true when user_discord_tokens missing
}
```

---

## Routing

| Path | What |
|---|---|
| `/integrations/discord` | List view (existing). Auto-detect + connected servers + "Add to Discord" CTA. |
| `/integrations/discord/[guild_id]` | **NEW.** Manage view, slide-over animation. |

**Slide animation:** transitions-dev `page-side-by-side` (08-page-side-by-side.md). Both pages mount inside a single parent; CSS class controls which is visible. Forward direction = right-to-left (Manage slides in from right). Back = left-to-right.

**Sidebar state:** Stays on "Discord Bot" item regardless of which sub-path. Sidebar matching uses `startsWith('/integrations/discord')` (already correct due to `exact: false` in nav_items).

---

## Manage Page Sections

```
┌────────────────────────────────────────────────────────────┐
│ ← Back   [icon] Server Name      [↗ Open in Discord]      │
│         512 members · Bot online · Synced 12s ago          │
├────────────────────────────────────────────────────────────┤
│                                                            │
│ 🔗 LINKED PROJECTS                                         │
│   ┌──────────────────────────────────────┐                │
│   │ Project A                            │                │
│   │ Channel: #welcome  Message: 82xxx    │                │
│   │ Manager: @admin    Buyer: @customer  │                │
│   │ [Edit Message] [Loader] [Remove]     │                │
│   └──────────────────────────────────────┘                │
│   (multiple project cards if applicable)                   │
│                                                            │
│   ⓘ Add a project: run /set_panel in Discord              │
│                                                            │
│ ⚙ UTILITY                                                  │
│   Moderation logs:                                         │
│     • Channel:  [dropdown of guild channels ▼]            │
│     • —or—                                                 │
│     • Webhook:  [____________________________]            │
│                                                            │
│ 🤖 BOT SETTINGS  [MAX PLAN]                                │
│   Avatar:        [Upload]                                  │
│   Banner:        [Upload]                                  │
│   Server nick:   [_________________]                       │
│   ⓘ Applied immediately. Not saved to our DB.             │
│                                                            │
│ ⚠ DANGER ZONE                                              │
│   Logout from this server  [Logout]                        │
│                                                            │
├────────────────────────────────────────────────────────────┤
│                                       [Save changes]       │
│                                       (sticky bottom-right)│
└────────────────────────────────────────────────────────────┘
```

### Behavior per section

**Linked Projects** (multiple, from `bot_guild_panels`):
- Each row in `bot_guild_panels` = one panel = one linked project + one channel in this guild.
- User can have multiple panels in the same guild (e.g., Project A in #welcome, Project B in #general). Each appears as a separate card.
- Editable inline (counts as page state, saved by global Save):
  - Panel title (`panel_title`)
  - Panel description (`panel_description`)
  - Manager role (`manager_role_id`) — dropdown from guild's roles
  - Buyer role (`buyer_role_id`) — dropdown
  - Loader script text (`loader_script_text`) — textarea
- Remove button: deletes the `bot_guild_panels` row + erases the Discord panel message.
- Adding a new linked project is NOT supported from dashboard — user must run `/set_panel` in Discord (intentional, matches existing bot UX where /set_panel handles channel selection + initial panel post).

**Utility** (new fields on `bot_guild_configs`):
- One of channel OR webhook URL (mutually exclusive).
- Channel dropdown populated from `GET /guilds/{id}/channels` (bot token).
- Webhook URL: free-form text input, validated against `https://discord.com/api/webhooks/...` pattern.
- Saved by global Save button.

**Bot Settings** (Max plan only):
- Avatar/banner: file upload → convert to base64 → `PATCH /guilds/{id}/members/@me` with `{ avatar: base64 }` or `{ banner: base64 }`. Applied immediately on upload, NOT persisted in our DB. Discord stores it.
- Server nickname (max 32 chars): text input → `PATCH /guilds/{id}/members/@me` with `{ nick: text }`. Applied on blur (debounced 600ms after last keystroke) — no separate Apply button.
- Plan gate: check `account.plan === 'max'` server-side on each endpoint call. UI shows lock overlay if not max plan.

**Danger Zone — Logout**:
- Confirm dialog (HeroUI AlertDialog).
- Backend: DELETE `bot_guild_configs` row (ON DELETE CASCADE removes `bot_guild_panels`).
- Semantic: sama kayak unbind API key (`/logout` slash command). Bot stays in the Discord guild — cuma association ke account-nya yang dilepas.
- After logout, next OAuth detection sweep akan auto-rebind LAGI kalau user masih admin di server + bot masih ada. Konsisten dengan flow OAuth detection di Q2. Buat permanently disconnect, kick bot dari server-nya (Discord server admin action).

**Save changes** (sticky bottom-right):
- Tracks dirty state across all inline-editable fields (panels + utility).
- One PATCH per dirty section (batched server-side for atomicity).
- Bot Settings excluded (immediate apply, separate flow).

---

## Data Model Changes

### New tables

```sql
CREATE TABLE user_discord_tokens (
  account_id          uuid        PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  access_token_enc    text        NOT NULL,
  refresh_token_enc   text        NOT NULL,
  expires_at          timestamptz NOT NULL,
  scope               text        NOT NULL,
  updated_at          timestamptz NOT NULL DEFAULT now()
);
```

### Alter existing tables

```sql
ALTER TABLE bot_guild_configs
  ADD COLUMN mod_log_channel_id   text,
  ADD COLUMN mod_log_webhook_url  text;
```

Migration: additive only. Existing rows get `NULL` for new columns (mod log unset).

---

## New API Endpoints

All under `/api/v3/integrations/discord/...`. Dashboard-only (session cookie auth, NOT bot bearer auth).

| Method | Path | Purpose |
|---|---|---|
| GET | `/bots` (existing, refactor) | List bound guilds for current user. Includes auto-bind via OAuth detection. |
| GET | `/guilds/[guild_id]` | Full detail: guild meta, linked panels, channels list, roles list, mod log settings. |
| PATCH | `/guilds/[guild_id]` | Update `mod_log_channel_id` OR `mod_log_webhook_url` (mutually exclusive). |
| DELETE | `/guilds/[guild_id]` | Logout (unbind account from guild). |
| PATCH | `/guilds/[guild_id]/panels/[panel_id]` | Update panel fields: title/description/manager_role/buyer_role/loader_script_text. |
| DELETE | `/guilds/[guild_id]/panels/[panel_id]` | Remove a linked project (deletes panel message in Discord). |
| POST | `/guilds/[guild_id]/bot-appearance` | Set per-guild bot avatar/banner/nickname. Plan-gated (max only). Not persisted. |

Each endpoint:
- Auth: session cookie (existing pattern from `v3.discord_bots.controller.ts`).
- Authorization: verify the user owns the binding (account_id match) before mutating.
- Error envelope: `models.err_response('...', 'CODE')` per CLAUDE.md.

---

## Frontend Implementation

### File structure

```
app/(dashboard)/integrations/discord/
├── page.tsx                          (existing, refactor for new endpoint shape)
├── [guild_id]/
│   ├── page.tsx                      (NEW — Manage view)
│   └── elements/
│       ├── header.tsx                (back + icon + name)
│       ├── linked_projects.tsx       (multi panel cards)
│       ├── utility_section.tsx       (mod log channel/webhook)
│       ├── bot_settings_section.tsx  (avatar/banner/nick, plan-gated)
│       ├── danger_zone.tsx           (logout button)
│       └── save_bar.tsx              (sticky bottom)
```

### Slide transition

Pakai `page-side-by-side` dari transitions-dev. Implementasi:
- Parent layout di `app/(dashboard)/integrations/discord/layout.tsx` (new): renders both list + Manage stacked.
- CSS controls which is visible based on URL pathname.
- Navigation via Next.js `router.push('/integrations/discord/[id]')` triggers slide-in.
- Back button: `router.back()` triggers slide-out.

CSS variables (already added in `globals.css` per earlier work):
```css
--page-slide-dur: 200ms;
--page-fade-dur: 200ms;
--page-slide-distance: 8px;
--page-blur: 3px;
```

(Need to add — currently `globals.css` has card-resize/text-swap/icon-swap/panel-slide. Add `page-side-by-side` variables + classes.)

---

## Invite URL

Frontend pakai `build_invite_url(bot_application_id)` di `page.tsx` (existing, ga berubah):

```
https://discord.com/oauth2/authorize?client_id={bot_app_id}&scope=bot+applications.commands&permissions=311328
```

`bot_application_id` udah dikembalikan dari endpoint `GET /api/v3/integrations/discord/bots`. No infrastructure work needed.

---

## Implementation Phases

Sequenced to ship value early, defer non-blocking work.

**Phase 1 — OAuth scope + token storage** (backend)
- Migration: `user_discord_tokens` table
- DAL: `user_discord_tokens.ts`
- Cipher helper: AES-256-GCM (reuse existing pattern)
- Update sign-in scope + token persistence
- Token refresh helper

**Phase 2 — Detection + auto-bind** (backend)
- Refactor `GET /api/v3/integrations/discord/bots` to use OAuth detection
- Filter by MANAGE_GUILD permission
- Auto-bind unbound shared guilds
- Surface `regrant_required: true` when user_discord_tokens missing

**Phase 3 — List view refinement** (frontend)
- Update existing `/integrations/discord/page.tsx` for new response shape
- "Sign in again to grant access" banner for `regrant_required`
- Per-row "Manage" navigates to `/integrations/discord/[guild_id]`

**Phase 4 — Manage page structure + Linked Projects + Utility** (full-stack)
- New route + layout with slide transition
- Migration: `bot_guild_configs.mod_log_channel_id` + `mod_log_webhook_url`
- API: GET/PATCH/DELETE `/guilds/[id]`, PATCH/DELETE `/guilds/[id]/panels/[panel_id]`
- Page sections: header, linked projects (inline edit), utility, danger zone, sticky save bar

**Phase 5 — Bot Settings** (full-stack, plan-gated)
- API: POST `/guilds/[id]/bot-appearance` (per-guild avatar/banner/nick)
- Plan gate: enforce `account.plan === 'max'`
- UI section with file upload + nickname input
- Lock overlay for non-max plans

Each phase ships independently. Phases 1-3 are minimum viable (OAuth detection + auto-bind, no Manage page yet). Phase 4 is the bulk of the feature.

---

## Out of Scope (v1)

- Adding NEW linked projects from dashboard (must use `/set_panel` in Discord)
- Global bot avatar/description (shared bot stays branded as Lua Aegis)
- Pagination on guild list (Discord returns up to 200; if >200 in real use, add pagination later)
- Webhook for ALL bot events (only mod log webhook supported initially)
- Bulk operations (e.g., logout from all servers)
- Audit log of dashboard changes (Discord audit log captures bot actions)

---

## Verification

End-to-end test path after implementation:

1. **OAuth scope:**
   - Sign out → sign in fresh → check DB: `user_discord_tokens` row exists for account
2. **Detection:**
   - Open `/integrations/discord` → endpoint returns guilds list
   - Add bot to a new Discord server via "Add to Discord" → return to dashboard → guild appears in list (auto-bound, no /login run)
3. **Manage page:**
   - Click "Manage" on a row → URL changes to `/integrations/discord/[id]`, slide animation plays, sidebar still highlights "Discord Bot"
   - Linked projects show actual `bot_guild_panels` rows
   - Edit panel title → click Save → DB updated → re-fetch shows new value
4. **Bot Settings (Max plan):**
   - On Max plan account: upload avatar → check Discord guild member list → bot shows new avatar in that server only
   - On non-Max plan: section shows lock overlay, upload disabled
5. **Logout** (semantic: unbind API key dari server):
   - Click Logout → confirm dialog → DELETE endpoint → list view shows server removed
   - Bot stays in Discord server, cuma association ke account dilepas
   - Next detection sweep akan auto-rebind kalau user masih admin (konsisten sama auto-bind flow). Buat permanently disconnect: kick bot dari server.
6. **Re-auth flow:**
   - Manually delete `user_discord_tokens` row → reload page → banner "Sign in again to grant access" appears → click → re-sign-in flow
7. **Invite URL:**
   - Click "Add to Discord" → `build_invite_url(bot_app_id)` constructs standard Discord OAuth URL → opens in new tab

---

## Risks & Open Questions

1. **Discord `guilds` scope adoption.** Existing sign-in scope = `identify email`. Forcing re-sign-in for existing users to grant `guilds` is mild friction. Banner CTA mitigates.
2. **Bot's `/users/@me/guilds` pagination cap.** Hard cap di **10 pages** (= 2000 guilds). Cukup buat 99% kasus. Kalau bot tembus 2000 guilds, perlu strategi lain (e.g., per-account guild lookup via stored guild_ids).
3. **Conflict handling depth.** Currently UI shows "Bound to another account" for conflict guilds. No "request transfer" flow — out of scope v1.
4. **Channel dropdown freshness.** Channels list cached client-side per Manage page load. If user adds a Discord channel mid-session, they must rescan.
