# Exec-logs redesign — HeroUI + WebSocket + unregistered capture

Extends `2026-06-04-executor-fingerprint-logs-design.md`. Approved design (chat 2026-06-04).

## Changes
1. **UI:** HeroUI `Accordion` (group per executor) → `Table` (cols: Status chip · Date · Discord ID ·
   Script Name · HWID · Loader Version · Actions[Details]). Details → `AppModal` with full entry. Keep search.
2. **Entry fields:** add `discord_id` (whitelist `__user_row.discord_id`; FFA/early-fail → null) +
   `script_name` (`script_row.name`). `roblox_user` stays removed.
3. **Unregistered capture (bounded, safe):** new read-only `get_unknown_fingerprint_header(req)` in
   `requestGuard.ts` — header `/^[a-z0-9]{1,40}-fingerprint$/` NOT in allowlist → sanitized NAME only.
   `get_executor_fingerprint` UNTOUCHED. Entry gets `executor: 'unregistered'` (FIXED key
   `execlog:unregistered`, never the attacker name) + `unregistered_header` field (display-only).
   No new Redis-key injection (single bounded key + capped list).
4. **WebSocket live-push (+ poll fallback):** new `/ws/exec-logs` in `server.ts`, auth = cookie +
   operator gate at upgrade (parse `__atmc__sess__` from Cookie header → `jose.jwtVerify` → `account_by_id`
   → discord_id === operator; reuse per-IP upgrade rate-limit). READ-ONLY (server only pushes). New Redis
   subscriber (`get_redis().duplicate()` via `get_redis_subscriber()` in `redis.ts`); `record()` also
   `PUBLISH execlog:new <entry>`; server subscribes → broadcasts to `Set<WebSocket>` of operators. Page:
   initial snapshot fetch + WS for new entries; WS fail/Redis-absent → fall back to existing 3s poll.
5. **Sidebar (operator-only):** add `operator_only?: boolean` to `nav_item`; "Logs" item → the URL,
   Solar icon, `operator_only: true`. Sidebar filters `operator_only` items unless logged-in discord_id
   === operator. `__OPERATOR_DISCORD_ID` moved to `lib/constants.ts` (shared by controller + sidebar).

## Files
EDIT: `lib/constants.ts`, `controller/v3/sync/v3.exec_fingerprint_logs.controller.ts`,
`core/cache/exec_log.ts`, `core/cache/redis.ts`, `core/security/requestGuard.ts`,
`controller/v9/v9.auth_init.controller.ts`, `server.ts`, `lib/nav_items.tsx`,
`components/layout/sidebar.tsx`, `app/(dashboard)/sync/executor-fingerprinting/logs/page.tsx`.
NO migration, NO loader change.

## Guardrails / security
- WS upgrade bypasses middleware → verify cookie + operator gate INLINE; read-only socket (no inbound msgs honored).
- Unregistered: validated name, single fixed key, capped → no key injection (re-checked).
- All additive on sensitive files (server.ts/auth_init/requestGuard). Hashes only; operator-only.
- `npx tsc --noEmit` must pass.
