# Loader stability hardening implementation plan

Date: 2026-08-02

Design: `docs/superpowers/specs/2026-08-02-loader-connection-stability-hardening-design.md`

Tracking: BRY-73, BRY-77, BRY-82, then BRY-72, BRY-74, BRY-76, BRY-78, BRY-79, and BRY-81

## Outcome

The work is complete only when a fresh Luraph-obfuscated loader built from the current source completes the normal customer entry path through the connected Roblox executor, survives the approved recovery scenarios without a false `Connection Lost`, and passes the repository, security, review, cleanup, and reporting gates.

The first run is a baseline, not a completion claim. Any failure becomes a reproducible test before its fix.

## Constraints

- Keep production traffic and production loader promotion out of scope until the release gates pass.
- Execute `/scripts/v4/loaders/:script_id.lua`; never execute the template, an injected bootstrap body, or the operator development route.
- Keep Luraph credentials, bootstrap secrets, user keys, session keys, WebSocket tokens, nonces, and request envelopes out of process arguments and persisted evidence.
- Do not edit `.luau/issues/loader.cust.luau`.
- Do not change the database schema in this work.
- Preserve every unrelated worktree change.
- Use Linear as the operational ledger before and after each material implementation slice.

## Phase 1: reproducible fresh artifact

### Task 1.1: add the local customer-path artifact builder

Files:

- Create `lua-aegis/scripts/__build_loader_customer_e2e.ts`.
- Add focused tests under `lua-aegis/test/` for the builder's pure validation helpers.
- Update `.gitignore` only if the local artifact or sanitized evidence path is not already covered.

Behavior:

1. Load the normal local environment files without printing their values.
2. Require `LOADER_CUSTOMER_E2E_BUILD=1`.
3. Require an HTTP origin whose hostname is loopback or an RFC1918 address. Reject public origins and URLs with credentials, query strings, or fragments.
4. Run `scripts/assert_loader_safe.ts` with `LOADER_SAFE_STRICT=1`.
5. Read the current template, branding, SDK, and bootstrap sources and record SHA-256 values.
6. Substitute the approved LAN origin, bootstrap-secret derivatives, and a fresh loader version.
7. Call `obfuscate_lua(..., "loader")` so the existing attested Luraph profile remains the source of truth.
8. Reject failed, undersized, placeholder-bearing, or plainly readable output.
9. Prepend branding and atomically replace only the gitignored local `core/loader/loader.obfuscated.luau` slot.
10. Write a sanitized manifest under `artifacts/e2e_audit/runtime/` with hashes, size, profile, origin, version, and timing. Never write source or credentials.

Verification:

```bash
cd lua-aegis
npx tsx --test test/loader_customer_e2e_builder.test.ts
npm run loader-safe
```

### Task 1.2: produce the artifact

1. Try the approved VPS-backed Luraph path if it is reachable.
2. If SSH remains unavailable, use the approved provider-direct fallback with the existing environment credential.
3. Generate one fresh artifact from the current dirty-worktree sources.
4. Record the artifact hash and confirm it differs from the plain template and the 31 July pending artifact.
5. Move BRY-82 to In Progress after the provider accepts the job.

Do not promote the artifact or change `.min_loader_version`.

## Phase 2: exact local customer path

### Task 2.1: build the application around the fresh artifact

1. Confirm port 3000 is free.
2. Remove `tsconfig.tsbuildinfo` if present before type validation.
3. Run the package type check and production build.
4. Start `server.boot.ts` with `NODE_ENV=production`, port 3000, and explicit LAN application and loader URLs.
5. Confirm HTTP and WebSocket listeners belong to Lua Aegis.

Verification:

```bash
cd lua-aegis
npx tsc --noEmit -p tsconfig.json
npm run build
NODE_ENV=production PORT=3000 npm run start:ws
```

### Task 2.2: prove the bytes before execution

Using a disposable fixture:

1. Fetch the normal loader route without a development query.
2. Confirm it returns the signed stage-zero bootstrap.
3. Fetch the init URL chosen by the bootstrap.
4. Confirm the response hash equals the fresh artifact hash.
5. Confirm the response differs from the template hash and contains no unresolved placeholder.
6. Confirm the request logs contain `luaegisinit.luau` and never `luaegisdev.luau`.
7. Confirm one intended MCP client is connected.

Store only sanitized proof.

## Phase 3: executor baseline and SDK regression

### Task 3.1: normal customer smoke

Send the customer entry shape through MCP:

```lua
script_key = "<disposable>"
loadstring(game:HttpGet("http://192.168.1.9:3000/scripts/v4/loaders/<script-id>.lua"))()
```

The command is assembled mechanically so the raw key is never printed. Collect MCP console output, loader test logs, session state, WebSocket lifecycle counts, and phase timings.

Pass conditions:

- The artifact and bootstrap checks remain valid.
- Authentication reaches v9 start.
- The protected script executes once.
- The SDK or direct loader receives the intended key without leaving it in shared globals.
- WebSocket reaches authenticated ready state or HTTP fallback remains healthy.
- No loader error, false policy kick, or `Connection Lost` appears.

### Task 3.2: SDK handoff regression

Run the public SDK entry through the same normal loader URL. Do not edit the customer reproduction file. Add or tighten deterministic tests first if the live failure reveals a missing key source, clearing race, or vararg handoff mismatch.

Relevant files if a fix is required:

- `lua-aegis/core/loader/sdk_library.lua`
- `lua-aegis/core/loader/build_bootstrap.ts`
- `lua-aegis/core/loader/loader.template.lua`
- `lua-aegis/test/sdk_key_handoff.test.ts`
- `lua-aegis/test/bootstrap_key_handoff.test.ts`
- `lua-aegis/test/loader_key_resolution.test.ts`

## Phase 4: connection correctness

Implement the smallest coherent correctness slice before the signed lease state machine.

### Task 4.1: identity-safe WebSocket replacement

Files:

- `lua-aegis/core/realtime/ws_registry.ts`
- `lua-aegis/server.ts`
- Focused WebSocket registry and runtime tests.

Changes:

- Unregister by exact socket or generation.
- Ignore close, message, pong, and error callbacks from stale sockets.
- Keep outbound messages pending until send success.
- Serialize the server tick.
- Exclude ping and pong frames from detailed Redis message logs.

Linear: BRY-74, then the WebSocket portion of BRY-76.

### Task 4.2: loader generation guards and recovery

Files:

- `lua-aegis/core/loader/loader.template.lua`
- Loader security and E2E tests.

Changes:

- Capture an exact socket and generation in every callback.
- Require an authenticated first frame before suppressing HTTP fallback.
- Close stale sockets before reconnecting.
- Keep one HTTP heartbeat attempt active at a time.
- Preserve `queue_on_teleport`, `queueonteleport`, and `syn.queue_on_teleport` continuation order.

Linear: BRY-74 and BRY-76.

### Task 4.3: typed retryable dependency outcomes

Files:

- `lua-aegis/controller/v9/v9.heartbeat.controller.ts`
- `lua-aegis/core/cache/session_cache.ts`
- `lua-aegis/core/database/dal/sessions.ts`
- Relevant v9 controller and session tests.

Changes:

- Separate missing, replay, terminal policy, and unavailable outcomes.
- Never manufacture a terminal policy result from a dependency failure.
- Keep authenticated revocation immediate.

Linear: BRY-72 and BRY-73.

Each task must add a failing deterministic regression before modifying runtime behavior.

## Phase 5: signed lease and host failover

After Phase 4 is green:

1. Add authenticated lease fields to start, heartbeat, WebSocket ready, and ping responses.
2. Add the serialized loader connection state machine.
3. Accept lease renewal only from authenticated responses or MAC-verified frames.
4. Add signed-candidate host rotation and bounded circuit breaking.
5. Contain executor HTTP workers when native cancellation is unavailable.

Relevant Linear issues: BRY-73, BRY-75, and BRY-78.

The server must remain backward compatible with deployed loaders. Every new behavior stays independently flag-gated.

## Phase 6: real executor acceptance

Run the gates in order and stop on the first failure:

1. One exact customer-path smoke.
2. Ten sequential cold and warm runs with disposable keys.
3. A 30-minute session with forced WebSocket loss, authenticated HTTP fallback, and return to WebSocket.
4. One rejoin with queued continuation.
5. Two consecutive teleports with continuation re-armed after each join.
6. Explicit revoke and script-disable terminal checks.
7. Outage shorter than the signed lease and outage longer than the signed lease.

Acceptance:

- Zero false terminal outcomes while authenticated lease headroom remains.
- Zero stale socket mutation.
- Zero overlapping heartbeat or tick operation per session.
- Zero scheduler gaps above 250 milliseconds in short functional runs.
- Warm-load p95 below five seconds, with init and start measured separately.
- No unbounded growth in executor workers, timers, socket registry entries, Redis keys, or process memory.
- Every disposable key, session, queued continuation, test process, and raw temporary artifact is cleaned up.

## Phase 7: verification and review

Run the narrow tests after each slice, then the full package gates:

```bash
cd lua-aegis
rm -f tsconfig.tsbuildinfo
npx tsc --noEmit -p tsconfig.json
npm run loader-safe
npm test
npm run build
```

The implementation review then runs in this order:

1. Simplify changed code without changing behavior. If the dedicated simplify skill remains unavailable, perform a manual duplication, naming, and control-flow pass.
2. Run the security review against the changed data flows, secrets, build artifact handling, auth results, and WebSocket messages.
3. Confirm the uncommitted diff contains no credentials before CodeRabbit.
4. Run CodeRabbit on the narrowest changed scope and fix every critical or warning finding.
5. Re-run the affected tests and CodeRabbit until no critical or warning finding remains.

## Phase 8: release evidence

1. Update every Linear issue with actual status, commands, sanitized measurements, blockers, and next action.
2. Update the existing Notion stability page with the same facts.
3. Generate the final PDF report with source hashes, test matrix, timings, recovery evidence, security review, code review, and remaining production gates.
4. Render and inspect the PDF before delivery.
5. Run a requirement-by-requirement completion audit against the design and this plan.

BRY-81 remains open until the final six-hour production-compatible soak passes. Local E2E success alone cannot close the hardening project.
