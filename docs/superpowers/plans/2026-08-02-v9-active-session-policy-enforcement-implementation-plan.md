# V9 active-session policy enforcement implementation plan

Date: 2026-08-02

Design: `docs/superpowers/specs/2026-08-02-v9-active-session-policy-enforcement-design.md`

Tracking: BRY-77 and BRY-82

## Outcome

The work is complete only when HTTP heartbeat, WebSocket connect, and every WebSocket renewal make the same PostgreSQL-backed policy decision before extending a lease. Revoke, script disable, and freeze must stop matching active sessions without turning a database or transport outage into a false policy kick.

Local tests and simulated fixture modes are not enough to promote the change. The database migration, disposable administrative mutation tests, rollback drill, cleanup proof, and six-hour soak remain separate release gates.

## Constraints

- Preserve every unrelated worktree change. Stage only files listed in the active implementation slice.
- Run `npm run db:backup` and confirm the snapshot before creating migration `137`.
- Generate only additive database changes. Do not apply the migration to a shared or production database without explicit operator approval.
- Keep Redis outside the active-policy decision. Redis may cache an allowed expiry but cannot produce an allow or terminal result.
- Keep raw keys, session keys, WebSocket tokens, nonces, envelopes, and unredacted session metadata out of logs and evidence.
- Execute the unchanged obfuscated customer artifact for live acceptance. Do not rebuild or promote it in this work.
- Keep `queue_on_teleport`, `queueonteleport`, and `syn.queue_on_teleport` continuation behavior unchanged.
- Use Linear as the operational ledger after every material slice.

## Phase 0: baseline and backup

### Task 0.1: record the current implementation baseline

Inspect and record the current behavior in:

- `lua-aegis/controller/v9/v9.heartbeat.controller.ts`
- `lua-aegis/server.ts`
- `lua-aegis/core/realtime/ws_registry.ts`
- `lua-aegis/core/database/dal/sessions.ts`
- `lua-aegis/controller/v3/keys/v3.keys_revoke.controller.ts`
- `lua-aegis/controller/v3/projects/v3.script_manage.controller.ts`
- `lua-aegis/controller/v3/projects/v3.users_manage.controller.ts`

Add failing regression coverage for these known defects before changing runtime behavior:

1. Revoke reports success even when `user_ban` fails.
2. HTTP heartbeat checks script status outside the lease refresh transaction.
3. WebSocket connect extends the lease before checking active policy.
4. WebSocket renewal extends the lease before re-reading policy.
5. Freeze bulk-expires sessions before an HTTP client can receive `user_frozen`.

### Task 0.2: repair the logical backup paginator

The first baseline backup exposed the PostgREST 1,000-row cap: `users.json`, `sessions.json`, and `activity.json` each stopped at exactly 1,000 rows. That snapshot is evidence of the defect, not an accepted database backup.

Files:

- Update `lua-aegis/scripts/db_backup.mjs` without removing the unrelated referral-table additions already present in the worktree.
- Add `lua-aegis/test/db_backup_contract.test.ts`.

Discover every exposed relation and its primary-key order from the authenticated PostgREST OpenAPI document, then read it with deterministic bounded pages. Keep an explicit fallback order only for a known legacy relation without a primary key; fail when any other relation lacks a stable order. Keep the existing core and referral tables as required relations so schema drift cannot silently remove them from a backup.

The configured `DATABASE_URL` points at an unrelated shadow database and `SUPABASE_DB_URL` is absent. The backup must refuse that direct connection instead of presenting the wrong database as a transactionally consistent snapshot. Use the Supabase service-role REST path and capture one fixed backup timestamp. For relations with `created_at`, exclude later inserts while retaining null legacy timestamps. Stream the full data pass to disk one page at a time, then run a primary-key-only verification pass against the same cutoff. Accept a relation only when its exact count and ordered identity hash match across both passes. Relations without a primary key verify the full explicit fallback tuple. Retry a changed relation from the beginning with a small bound. Reject duplicate primary-key tuples with a private, disk-sorted identity file so non-adjacent repeats cannot evade detection and production memory remains bounded. Also reject unsafe JavaScript representations of PostgreSQL `int8` values, short pages, and downloaded counts that differ from the exact count.

Write into a temporary directory and publish the final snapshot directory only after every required relation passes. Use private directory and file modes and keep only one page in memory. The manifest records the source kind, honest identity-stable per-relation consistency level, schema hash, relation name, primary-key order, cutoff field, exact count, downloaded count, page count, file hash, identity hash, and completion timestamp. It must not contain URLs, environment values, or connection credentials. This is a complete stabilized logical backup, not a cross-table PostgreSQL transaction snapshot. Row contents are captured during the streamed data pass and are not claimed to share one database transaction.

### Task 0.3: create the required logical snapshot

Run from `lua-aegis/`:

```bash
npm run db:backup
```

Confirm all of the following before creating migration SQL:

- The command exits zero.
- It reports no failed table.
- A new `backups/snapshot_<timestamp>/` directory exists.
- The snapshot contains `sessions.json`, `users.json`, `scripts.json`, and `projects.json`.
- The manifest lists every relation exposed at backup time and proves the streamed data pass and identity verification pass had the same exact count and ordered identity hash at the fixed cutoff.
- Every downloaded count equals the exact server count; a suspicious exact 1,000-row boundary is not accepted without this proof.
- The manifest labels its consistency as stabilized per relation and does not claim cross-table transactional consistency.
- The backup directory is not staged or committed.

## Phase 1: additive PostgreSQL contracts

### Task 1.1: persist session authority kind

Files:

- Create `lua-aegis/core/database/migrations/137_v9_active_session_policy.sql`.
- Update `lua-aegis/models/db/sessions.models.ts`.
- Update `lua-aegis/core/database/dal/sessions.ts`.
- Update `lua-aegis/core/security/session_store.ts`.
- Add migration contract tests to `lua-aegis/test/migration_contracts.test.ts`.

Add nullable `sessions.auth_kind` with a check constraint allowing only `claimed` or `ffa`. Every new session insert must write one of those values. The central session store derives the value from the authenticated creation path so individual controllers cannot omit it.

Do not bulk-backfill existing rows. Add the rollout modes `off`, `shadow`, and `on` behind `ACTIVE_SESSION_POLICY_REFRESH`:

- `off`: new sessions still receive `auth_kind`; existing renewal behavior remains unchanged.
- `shadow`: a locked legacy session receives a one-time marker before the old renewal path runs. Null-user legacy rows qualify as FFA only when the script is FFA and the stored legacy key label is exactly `ffa`; all other ambiguous rows are treated as claimed.
- `on`: the atomic policy result owns renewal and terminal delivery.

Before `on`, require one full 360-second maximum heartbeat lease plus margin in `shadow`, then verify there are zero active null-marker sessions. New sessions cannot omit the marker. A future user delete can set `user_id` to null without changing `auth_kind=claimed`.

The migration also adds a service-role-only shadow-marker RPC. It locks the exact session, returns an existing marker unchanged, stamps `claimed` when the legacy row still has a user ID, and stamps `ffa` only when a null-user legacy row belongs to an FFA script and has the exact legacy `ffa` key label. Shadow mode calls this helper before the old refresh path. Its errors do not permit cutover and are counted without logging metadata.

### Task 1.2: add the atomic policy-refresh RPC

Create service-role-only function:

```text
public.v9_refresh_active_session_policy(
  p_session_id text,
  p_expected_project_id uuid,
  p_extend_s integer
)
```

Return only:

- `decision`: `allow` or `terminal`.
- `terminal_reason`: stable internal reason or null.
- `client_outcome`: stable loader status or null.
- `expires_at`: authoritative expiry only on allow.
- Bounded scheduled-shutdown key, title, and description fields.

The function must:

1. Validate the extension window and use database time.
2. Lock the exact session `FOR UPDATE`.
3. Validate project, protocol, start state, marker, and expiry.
4. Evaluate bounded scheduled-shutdown metadata.
5. For `claimed`, lock the referenced user `FOR SHARE`, then evaluate project scope, banned, frozen, and strict time expiry.
6. Lock the referenced script `FOR SHARE`, then require the same project and `status='active'`.
7. Update `expires_at` only after every policy check allows.
8. Return the expiry persisted by that update.

Lock order is always session, user, then script. Terminal precedence is session invalid or expired, scheduled shutdown, user banned, user frozen, user time-expired, user missing or cross-project, then script missing or inactive. `key_expire < database_now` is terminal; equality is still allowed.

Use `SECURITY DEFINER`, `SET search_path = public`, fully qualified table references, bounded text extraction, and explicit execution revocation from `PUBLIC`, `anon`, and `authenticated`. Grant only `service_role`.

### Task 1.3: add bounded target snapshots

The same migration adds service-role-only target functions for:

- Exact user and project.
- Exact script and project.
- Every claimed session in one project.

Each function returns an exact count from the same SQL snapshot and at most 1,000 session IDs ordered by `created_at DESC, session_id ASC`. A zero-row result still returns count zero. No function returns keys, tokens, metadata, or user content.

Add typed DAL wrappers that convert malformed RPC output or RPC exceptions into explicit failures. Do not reuse `sessions_active_by_user`, which is not project-scoped.

### Task 1.4: prove the database contract

Automated contract tests must verify:

- Additive column and constraint.
- Explicit search path and service-role-only grants.
- Lock order and update-after-policy ordering.
- Strict key-expiry boundary.
- FFA still requires an active script.
- Snapshot scope, ordering, cap, and count contract.

Add a separately gated isolated-database self-test for terminal precedence and two-connection serialization. It must not run against the shared database by default.

## Phase 2: typed policy and delivery modules

### Task 2.1: map policy results

Files:

- Create `lua-aegis/core/security/active_session_policy.ts`.
- Add `lua-aegis/test/active_session_policy.test.ts`.

Expose one typed result:

```text
allow       -> authoritative expires_at
terminal    -> internal reason, client outcome, bounded payload
unavailable -> no authority claim
```

Map terminal outcomes to existing loader keys:

- `user_banned` to `key_banned`.
- `user_frozen`, missing user, or scope mismatch to `key_invalid`.
- `user_expired` to `key_expired`.
- missing or inactive script to `script_inactive`.
- scheduled shutdown to its bounded key or title and description payload.
- invalid, missing, or expired session to `expired`.

Malformed rows and RPC errors map to unavailable. They must never map to terminal.

### Task 2.2: dispatch verified terminal decisions

Files:

- Create `lua-aegis/core/security/active_session_terminal.ts`.
- Add focused dispatcher tests.

For each exact session target:

1. Enqueue one bounded final payload when possible.
2. Call `ws_registry.notify_shutdown`.
3. If a live local socket received the authenticated kick, force-expire that exact project-scoped session and invalidate its cache.
4. If the registry missed, clear the WebSocket token but leave the row loadable for an authenticated HTTP terminal response.
5. Record only counts, internal reasons, and sanitized failures.

The HTTP heartbeat owns a separate finalization step: construct the sealed terminal response first, then force-expire the exact session because the current request has already retained the key needed to deliver the decision.

## Phase 3: HTTP and WebSocket policy ownership

### Task 3.1: wire v9 heartbeat

Update `lua-aegis/controller/v9/v9.heartbeat.controller.ts`:

1. Keep the current session-key lookup, envelope verification, and nonce consumption order.
2. Remove the cached script lookup and inline scheduled-shutdown branch.
3. Call active policy before any refresh or outbound drain.
4. On allow, drain outbound and return the authoritative RPC expiry.
5. On terminal, create a sealed non-`ok` v9 response with the matching message payload, then finalize expiration.
6. On unavailable, return `v9_retryable()` without extending the lease or manufacturing a reason.

Keep game-kick and debug ingestion non-authoritative. They may run only after envelope authentication and cannot affect the policy result.

### Task 3.2: wire WebSocket connect

Update `lua-aegis/server.ts` after upgrade authentication and exact socket registration:

- Run policy before `notify_ready`.
- Allow sends `ready` using the RPC expiry.
- Terminal sends one authenticated kick, stops ownership, and closes.
- Unavailable closes with code 1013 and no policy kick so HTTP fallback can retry inside the previous lease.
- Remove the unconditional connect-time `session_refresh`.

The existing ready-drop fixture may claim a session only after policy allow and an authenticated ready frame.

### Task 3.3: wire WebSocket renewal

Retain exact socket, generation, pong-freshness, and single-flight guards. Replace refresh-then-read with:

1. Active policy refresh.
2. Allow: authenticated lease ping followed by outbound pumping.
3. Terminal: dispatcher, interval stop, and no later callback mutation.
4. Unavailable: no refresh, no lease ping, no policy close; the next tick may recover while the client remains bounded by its last lease.

Add behavior tests around the extracted policy-owned renewal helper. Source-order assertions remain useful but cannot be the only proof.

## Phase 4: administrative actions

### Task 4.1: key revoke

Update `lua-aegis/controller/v3/keys/v3.keys_revoke.controller.ts`:

- Propagate `user_ban` failure and return the canonical internal error envelope.
- After a committed ban, load the exact user-and-project snapshot and dispatch `user_banned`.
- Keep repeated revoke idempotent and cross-tenant responses non-enumerating.

### Task 4.2: script disable

Update the JSON status branch in `lua-aegis/controller/v3/projects/v3.script_manage.controller.ts`:

- Await the authoritative inactive write and both cache invalidations.
- Dispatch only after transition to inactive.
- Reactivation never revives expired sessions.

### Task 4.3: freeze

Update `lua-aegis/controller/v3/projects/v3.users_manage.controller.ts`:

- Remove the immediate `sessions_force_expire_by_users` and `sessions_force_expire_by_project` calls.
- After a successful freeze, dispatch the exact user scope or claimed-project scope.
- Keep unfreeze free of session revival.

Controller tests must prove mutation-before-dispatch ordering, project scope, false-success prevention, and notification failure isolation.

## Phase 5: private fixture modes

### Task 5.1: share one edge-safe origin validator

Files:

- Create `lua-aegis/core/loader/customer_e2e_origin.ts`.
- Update `lua-aegis/core/loader/customer_e2e_build.ts` to reuse and re-export it.
- Update `lua-aegis/middleware.ts`.
- Update `lua-aegis/server.ts`.
- Extend the customer E2E origin and host-routing tests.

The validator accepts only credential-free `http:` origins with an explicit port, root path, no query or fragment, and localhost, loopback, or RFC1918 addressing. Middleware and the custom server compare the full normalized host, including the port. Invalid configuration disables every fixture mode.

### Task 5.2: add exact policy-fault modes

Create a small typed fixture matcher shared by heartbeat and WebSocket policy calls. Modes are:

- `banned`.
- `disabled`.
- `dependency-short`.
- `dependency-long`.
- Existing `ready-drop-recover` compatibility.

Every mode requires the runtime flag, private origin, exact script UUID, user UUID, Roblox job UUID, not-before timestamp, request host, and a one-session claim. Banned and disabled return the normal terminal policy shape without mutating database authority. Dependency modes return unavailable without refresh or ping for their bounded interval.

Tests must prove that one wrong gate disables the mode and that a public, malformed, credentialed, portless, non-root, query-bearing, fragment-bearing, or non-HTTP origin cannot activate it.

## Phase 6: verification

Run narrow tests after each slice, then the package gates:

```bash
cd lua-aegis
rm -f tsconfig.tsbuildinfo
npx tsc --noEmit -p tsconfig.json
npm run loader-safe
npm test
npm run build
```

Then perform the required review order:

1. Simplify the changed code without altering behavior. If the dedicated simplify skill is unavailable, run a manual duplication, naming, and control-flow pass.
2. Run the security review over RPC privileges, lock ordering, tenant scope, terminal mapping, secrets, E2E gates, and WebSocket generation safety.
3. Run code review on the narrow changed scope and fix every critical or warning finding.
4. Re-run all affected tests after each fix.

## Phase 7: exact executor acceptance

Use the current unchanged obfuscated artifact and one disposable fixture. Record artifact and manifest hashes before and after each case.

Run one fresh session for each case:

1. `banned`: authenticated ready, one terminal decision, no later renewal.
2. `disabled`: authenticated ready, one script-disabled decision, no later renewal.
3. `dependency-short`: retryable interval, no terminal action, later authenticated renewal before the previous lease expires.
4. `dependency-long`: no renewal during the fault, terminal client action only after the captured pre-fault lease expires.
5. `ready-drop-recover`: selected-node loss, HTTP fallback, and recovered authenticated WebSocket before lease expiry.

The harness must select one explicit MCP client and must not provision, clean up, rebuild, change Redis configuration, apply migrations, or call real admin mutation endpoints.

Real revoke and disable wiring requires a later approved disposable-resource test after the migration is applied to an isolated database.

## Phase 8: evidence and release gates

1. Update BRY-77 with commits, commands, sanitized results, confidence changes, blockers, and next action.
2. Update the existing Notion hardening page with the same source-backed status.
3. Generate and visually inspect a new PDF checkpoint.
4. Verify the PDF and external systems contain no raw secret or full session identifier.
5. Run a requirement-by-requirement completion audit against the design and this plan.

Do not close BRY-77 or mark the hardening goal complete until the isolated migration test, real disposable admin mutations, cleanup proof, rollback drill, Redis durability decision, and final six-hour soak are all complete.
