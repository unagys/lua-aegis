# V9 active-session policy enforcement design

Status: approved; amended during implementation planning

Date: 2026-08-02

## Context

The current v9 loader correctly treats transport and dependency failures as retryable while an authenticated lease remains valid. It also checks script status on the HTTP heartbeat path. Two active-session gaps remain:

1. Revoking a claimed key bans the user row but does not force-expire or notify existing v9 sessions. A healthy WebSocket can continue renewing the session.
2. Disabling a script blocks new authentication and the HTTP heartbeat, but the WebSocket renewal tick does not re-check script status before extending the lease.

Frozen and time-expired keys have the same underlying problem. New authentication rejects them, but a session that already owns a healthy WebSocket does not share that policy decision.

These are policy consistency defects. The fix must not weaken the connection-recovery work by converting infrastructure errors into user kicks.

## Decision

Use one PostgreSQL policy-refresh operation for HTTP heartbeat, WebSocket connect, and WebSocket renewal. It resolves policy and extends the lease in one database transaction. Administrative revoke, disable, and freeze actions also perform a scoped best-effort notification sweep so connected clients receive the decision immediately.

PostgreSQL remains authoritative. Redis remains an optional acceleration layer and cannot decide active-session policy. This requires an additive RPC migration. Before implementation, run `npm run db:backup` inside `lua-aegis/` and confirm the resulting snapshot. Applying the migration to a shared or production database remains a separate operator action.

## Considered approaches

### Shared evaluator plus proactive terminal sweep - selected

HTTP and WebSocket renewal call the same atomic policy-refresh operation. Administrative actions first commit the authoritative user or script state, then enumerate a bounded snapshot of matching active sessions and notify them.

This gives consistent policy decisions, closes the WebSocket bypass, and provides fast user feedback. It adds one direct PostgreSQL policy transaction per renewal cycle. Dependency failures must therefore remain typed and non-terminal.

### WebSocket-only periodic revalidation

The WebSocket tick could duplicate the existing HTTP script check and add a user lookup. This is a smaller patch, but policy mapping would remain duplicated. The two transports could drift again, and administrative actions would still wait up to one tick before notifying the client.

### Keep HTTP authoritative while WebSocket is connected

The loader could continue HTTP heartbeats even with a healthy WebSocket. This would reuse the current HTTP policy gate but restore duplicate liveness traffic and overlapping transport ownership. It conflicts with the existing recovery design and increases load without fixing the policy boundary itself.

## Safety invariants

1. A session lease is extended only by the same PostgreSQL transaction that resolves the current session, user, and script policy to allow.
2. A banned, frozen, time-expired, missing, or cross-project user is terminal for a claimed-key session.
3. A missing or inactive script is terminal.
4. A database or policy RPC failure is unavailable, never terminal. Redis failure cannot change a policy result because policy refresh bypasses Redis.
5. An unavailable decision does not refresh the session, emit an authenticated lease frame, or manufacture a user-facing policy reason.
6. A verified terminal decision overrides remaining lease time.
7. FFA sessions have no user row and skip user policy, but they still require an active script.
8. Reset and no-HWID user states remain valid for an already authenticated session unless another terminal field applies. They support legitimate reset and rebind flows.
9. Administrative actions stay tenant-scoped and never enumerate or mutate another project.
10. Connect-time WebSocket refresh uses the same policy operation as every later renewal.
11. Raw keys, session keys, WebSocket tokens, nonces, and envelopes are never logged or returned by the policy layer.

## Components

### Atomic policy-refresh RPC

Add an additive PostgreSQL RPC that locks the exact session row, evaluates current user and script authority, and conditionally extends the session in one transaction. The session update is never a separate query after policy evaluation.

The RPC accepts the exact session ID, expected project ID, and extension window. Database time is authoritative; the caller does not supply `now`. It returns an allow or terminal row. TypeScript maps an RPC exception to unavailable.

- `allow`: policy passed and the transaction returned the refreshed authoritative expiry.
- `terminal`: the authority is present and proves a specific policy rejection.
- `unavailable`: the TypeScript result when the RPC fails and policy cannot be determined.

The operation locks the session row `FOR UPDATE`, then locks the referenced user and script authority rows `FOR SHARE` in a consistent order before deciding. Concurrent user/script updates and lease renewal therefore serialize at the database boundary. If an administrative mutation commits first, renewal sees terminal. If renewal commits first, its lease extension occurred before the policy change became authoritative.

The operation verifies the session is started, unexpired, and still belongs to the expected project. For claimed-key sessions it joins the user row by `session.user_id` and project. FFA sessions skip the user join. It reads script state directly from PostgreSQL. No Redis result participates in the decision. Existing refresh-throttle headroom may skip the expiry write, but it never skips the policy checks or returns a lease beyond the authoritative session expiry.

The current `sessions.user_id` foreign key uses `ON DELETE SET NULL`, while FFA sessions also store a null user ID. The migration therefore adds a nullable `auth_kind` column constrained to `claimed` or `ffa`, and every new session creation writes it explicitly. Policy refresh never infers FFA from a null user ID. A missing marker is terminal once the new policy path is enabled.

The nullable column avoids a bulk backfill. Rollout uses `ACTIVE_SESSION_POLICY_REFRESH=off|shadow|on`. The migration and explicit writer deploy first in `off`. In `shadow`, a service-role-only helper locks each renewing legacy session and stamps the marker once before the old refresh path runs. A legacy row with a non-null user ID becomes `claimed`. A null-user row becomes `ffa` only when its script is FFA and its legacy key label is exactly `ffa`; every other ambiguous row becomes `claimed`. After at least one 360-second maximum lease window plus margin, an exact query must show zero active null-marker sessions before switching to `on`. The one-time shadow rule is not used after cutover.

PostgreSQL exceptions surface as unavailable in TypeScript. A successful RPC result is never reconstructed from cached rows. The function returns only the typed policy code, refreshed expiry, and bounded terminal display fields. It never returns session metadata, keys, tokens, or envelopes.

The migration defines an explicit `search_path`, revokes public execution, and grants execution only to the service-role path already used by server DALs. It does not add a client-callable policy surface.

The terminal result contains an internal reason and a stable client outcome. Initial outcomes are:

| Authority state | Client outcome | Internal reason |
| --- | --- | --- |
| User status is banned | `key_banned` | `user_banned` |
| User has `frozen_at` | `key_invalid` | `user_frozen` |
| User `key_expire` is in the past | `key_expired` | `user_expired` |
| Claimed user row is missing or belongs to another project | `key_invalid` | `user_missing` or `user_scope_mismatch` |
| Script is missing or inactive | `script_inactive` | `script_inactive` |

Terminal precedence is deterministic: missing or expired session, scheduled owner shutdown, banned user, frozen user, time-expired user, missing or cross-project user, then missing or inactive script. `key_expire < database_now` is terminal, matching the current key resolver boundary. Scheduled shutdown returns only its bounded title, description, or kick key fields. The operation does not read the raw customer key.

Add a focused TypeScript module under `lua-aegis/core/security/` that maps RPC rows to the existing sealed v9 outcomes. HTTP and WebSocket callers consume this typed result instead of duplicating policy text.

### Terminal-session dispatcher

Add one reusable server-side helper that applies a verified terminal policy to a bounded snapshot of known session targets:

1. Enqueue a bounded final message when possible.
2. Call `ws_registry.notify_shutdown` for each exact session ID.
3. If a live local socket received the authenticated terminal frame, force-expire that exact session and invalidate its cache.
4. If no local socket exists, leave the row loadable so the next authenticated HTTP heartbeat can seal the specific terminal result. `notify_shutdown` still clears its persisted WebSocket token.
5. Record a sanitized audit result with targets, live notifications, deferred HTTP decisions, and failures.

The authoritative state mutation always comes first. Notification is best-effort and cannot roll back a successful ban, freeze, expiry, or script disable. If immediate enumeration fails, the atomic policy-refresh operation still prevents another authorized extension at WebSocket connect, the next WebSocket tick, or the next HTTP heartbeat.

Add project-scoped DAL operations that list a bounded snapshot of exact session IDs. User targeting requires both `user_id` and `project_id`. Script targeting requires both `script_id` and `project_id`. Project-wide freeze targets only claimed-key sessions in that project. Each query returns the exact matching count and at most 1,000 session IDs, ordered by `created_at` descending and `session_id` ascending. A count above the returned row count is recorded as overflow and relies on atomic policy refresh rather than an unbounded notification loop.

The sweep has snapshot semantics. A concurrent session that misses notification is still denied by start-time policy or the atomic policy-refresh operation. The design does not claim that enumeration and authority mutation are one cross-table transaction.

For a live local WebSocket, the dispatcher sends the specific authenticated kick first, then force-expires that exact session. For an HTTP-only or remote-process session, the authoritative user or script state remains terminal; its next authenticated heartbeat receives the sealed policy outcome and force-expires the session. A registry miss must not erase the row before that HTTP response can be authenticated.

## HTTP heartbeat flow

The v9 heartbeat keeps its current authentication order:

1. Validate the session ID shape.
2. Load the session to obtain the per-session key.
3. Parse and authenticate the v9 envelope and consume its nonce.
4. Call the atomic policy-refresh operation, including scheduled shutdown metadata.
5. Drain outbound messages.
6. Return the authenticated expiry produced by the policy-refresh transaction.

If policy is unavailable, return the existing authenticated retryable response. If policy is terminal, return the existing sealed terminal response, notify any live WebSocket, and force-expire after the response path has retained the session key needed for sealing. Only `allow` returns a renewed lease.

The current inline script-status check moves into the shared evaluator.

## WebSocket renewal flow

The WebSocket tick must change order. It currently refreshes first and inspects the fresh session afterward. The new order is:

1. Verify exact socket identity, generation, application pong freshness, and single-flight tick ownership.
2. Call the atomic policy-refresh operation for the exact session and expected project, including scheduled shutdown metadata.
3. If terminal, dispatch the terminal result, stop the tick, and close the socket with the existing authenticated kick path.
4. If unavailable, do not refresh or emit an authenticated lease ping. Leave the connection transport open so a later tick may recover, while the client remains bounded by its last lease.
5. If allowed, emit the authenticated lease ping using the expiry returned by the transaction and pump outbound messages.

This order prevents even one unauthorized lease extension after a confirmed ban or disable.

The initial refresh performed immediately after WebSocket upgrade must use the same operation. The server attaches handlers and registers the exact socket, then calls policy refresh. It sends the authenticated `ready` frame only after allow. Terminal sends one authenticated kick and closes. Unavailable closes with WebSocket code 1013 and no policy kick, so the loader immediately falls back to HTTP while retaining only its prior authenticated lease.

## Administrative action wiring

### Key revoke

After ownership checks pass, the revoke controller bans the user row first. `user_ban` failures must propagate; the controller must not swallow them or return a false success. It then enumerates a project-scoped snapshot of that user's active sessions and dispatches `user_banned` to locally connected targets.

The API keeps its existing response envelope. A notification failure is audited but does not undo a committed ban. A repeated revoke remains idempotent.

### Script disable

The script controller writes `inactive` first and waits for the existing script and bootstrap cache invalidations. It then enumerates a project-scoped snapshot and dispatches `script_inactive` to locally connected targets. Policy refresh bypasses the script cache, so a stale pre-disable cache entry cannot produce allow.

Reactivating a script does not revive expired sessions. Users must start a new authenticated session.

### Freeze

Freeze actions use the same project-scoped target operation and dispatch `user_frozen`. This change replaces the current immediate `sessions_force_expire_by_users` and `sessions_force_expire_by_project` calls in the freeze controllers. Those bulk expiry calls must not run before terminal delivery because they make the next HTTP heartbeat resolve as generic session expiry instead of a sealed `user_frozen` decision.

The bounded dispatcher owns freeze termination. A matching live local WebSocket receives the sealed kick before its exact session row is expired. A registry miss remains row-loadable until an authenticated HTTP heartbeat receives the specific terminal result and expires the session. The atomic policy operation blocks every matching session from renewing in the meantime. Unfreeze never revives old sessions.

## Failure handling

- Policy RPC throws: return or retain retryable state; do not refresh.
- The initial session lookup needed for envelope authentication throws: retain the current retryable behavior; do not refresh.
- Session row is genuinely missing or expired: terminal `expired` behavior remains unchanged.
- Outbound enqueue fails: continue expiration and direct WebSocket notification.
- WebSocket registry has no matching local socket: revoke its persisted token but leave the row loadable. Another process or the next authenticated HTTP heartbeat observes the terminal user or script state, returns the sealed outcome, and expires the session.
- Bulk enumeration fails after an administrative mutation: audit the incomplete immediate sweep. Atomic policy refresh is the backstop.
- Script or user cache invalidation fails: new authentication may return retryable or use its existing safe invalidation contract, but active-session policy reads PostgreSQL directly and cannot use stale cache data.

## Observability

Record counts and internal reasons, not secrets:

- Policy decisions by transport: allow, terminal, unavailable.
- Terminal reason: user banned, frozen, expired, missing, scope mismatch, script inactive, session expired, scheduled shutdown.
- Administrative sweep: sessions found, sessions expired, live sockets notified, registry misses, failures.
- Renewal skipped because policy was unavailable.

Session identifiers in operational logs remain truncated or hashed according to current patterns.

## Testing

### Pure and controller tests

- Every user status, precedence combination, and exact time boundary maps to the expected typed result.
- FFA skips user lookup but still requires an active script.
- RPC/database failure produces unavailable.
- A policy mutation committed between the initial session read and renewal cannot produce one extra lease extension.
- HTTP heartbeat does not call session refresh on terminal or unavailable policy.
- HTTP terminal responses remain sealed and use the existing v9 envelope.
- Revoke, disable, and freeze stay project-scoped and call the dispatcher only after the authoritative mutation succeeds.
- The E2E-origin validator accepts explicit-port localhost, loopback, and RFC1918 origins. With every other fixture variable valid, it rejects public hosts, malformed URLs, credentials, non-root paths, queries, fragments, missing ports, and non-HTTP schemes, leaving every simulated mode disabled.

### WebSocket tests

- WebSocket connect and every tick use atomic policy refresh before lease emission.
- Banned, frozen, expired, missing-user, and inactive-script decisions send one authenticated kick, revoke the WebSocket token, close once, and stop future ticks.
- Dependency-unavailable ticks do not refresh, do not emit lease pings, and do not close as a policy kick.
- Recovery after one unavailable tick can resume before the prior authenticated lease expires.
- Old socket callbacks cannot notify, refresh, or unregister a replacement generation.

### Real executor acceptance

Use the unchanged current obfuscated artifact and the disposable customer fixture. Extend the existing production-inert E2E seam with explicit modes for banned, disabled, dependency-short, and dependency-long outcomes. Every mode must require the customer-E2E runtime flag, exact mode allowlist, script UUID, user UUID, job UUID, not-before timestamp, and a validated private E2E origin.

The code-level gate accepts `E2E_LOADER_ORIGIN` only when it parses as a credential-free `http:` URL with an explicit numeric port, root path, no query or fragment, and a host that is `localhost`, an IP loopback address, or an IPv4 RFC1918 address. The same validator guards the HTTP and WebSocket simulation seams. `NODE_ENV` is not part of this gate because the local customer E2E server deliberately runs its production build. If the origin is public, malformed, missing its explicit port, or contains credentials or a non-root path, every simulated mode stays disabled even when all other fixture variables are present. Exact fixture identifiers and the not-before boundary remain mandatory after origin validation.

Run one exact scenario per fresh session:

1. Connected session receives a simulated fixture-scoped banned decision and terminates once with the correct user message.
2. Connected session receives a simulated fixture-scoped disabled-script decision and terminates once.
3. A fixture-scoped dependency outage shorter than the authenticated lease produces no false terminal outcome and recovers.
4. The same outage longer than the lease produces a terminal client outcome only when the authenticated lease expires.

Simulated modes prove loader behavior without modifying shared user, script, Redis, or Supabase state. They do not prove administrative database wiring. A later approved disposable-resource run must exercise the real revoke and disable endpoints and restore only the exact fixture state.

## Rollout

1. Back up the database and add `sessions.auth_kind`, the policy-refresh RPC, and bounded target RPCs as a new additive migration. Do not edit an existing migration or bulk-backfill active sessions.
2. Deploy explicit `claimed` or `ffa` session writes and wire HTTP heartbeat, WebSocket connect, and WebSocket renewal under `ACTIVE_SESSION_POLICY_REFRESH=off`.
3. Switch to `shadow`, wait at least one 360-second maximum lease window plus margin, and verify an exact query returns zero active null-marker sessions.
4. Switch a scoped canary to `on`; do not enable the administrative sweeps until that canary passes.
5. Enable revoke, disable, and freeze notification sweeps behind their existing authenticated controllers after the canary passes.
6. Run the full automated suite, typecheck, loader safety guard, production build, security review, and code review.
7. Run exact-fixture executor acceptance with no shared configuration mutation.
8. Run approved real administrative mutation tests only on isolated disposable resources.
9. Keep BRY-77 and BRY-82 In Progress until rollback and six-hour soak gates also pass.

## Non-goals

- Indefinite offline authorization.
- Making Redis authoritative.
- Changing the v9 envelope or loader artifact format.
- Treating a simulated terminal decision as proof that an administrative database mutation is wired correctly.
- Enabling production promotion without rollback, durability, cleanup, soak, and operator approval.

## Acceptance criteria

- HTTP heartbeat, WebSocket connect, and WebSocket renewal use the same atomic active-session policy refresh.
- No terminal or unavailable decision can extend a lease.
- Every new session has an explicit `claimed` or `ffa` marker before policy refresh can be enabled; a deleted claimed user cannot become FFA through `ON DELETE SET NULL`.
- Revoke, disable, and freeze immediately terminate every matching live local WebSocket found in the 1,000-session notification snapshot. Every other matching session is denied before its next lease extension at WebSocket connect, WebSocket renewal, or HTTP heartbeat.
- Transport and dependency failures remain retryable until the last authenticated lease expires.
- Automated and real-executor evidence covers both terminal and recoverable outcomes.
- No secrets appear in logs, artifacts, Linear, Notion, or the final report.
