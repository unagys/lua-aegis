# Loader v9 performance and compatibility design

Date: 2026-08-01
Status: Core compatibility and cache work implemented; backend fast-path phases remain planned
Scope: Existing loader and v9 endpoint surface only

## Context

Recent production telemetry showed a loader `load_s` median of 6.607 seconds and a p95 of 18.796 seconds. The local loader benchmark is much faster: the 500 KB case completes in about 128 milliseconds on the desktop Luau harness. Network and backend work dominate production startup time.

The same incident exposed a second problem. A regional node could be alive while serving an older auth runtime or loader gate. The loader selected that node and received `OUTDATED_LOADER` even though the bootstrap itself was current. US and EU nodes had to be drained while Singapore handled authentication.

The implementation includes a cached shared loader, a format-1 ciphertext cache, signed auth-node seeds, asynchronous node sync, deferred format-2 delivery, and phase telemetry. This design records the shipped compatibility work and the remaining backend phases.

## Release scope

This release implements exact node compatibility checks, signed node selection, sealed-origin confirmation for regional false `OUTDATED_LOADER` responses, latest-artifact semantics for every `v` query value, flat-file workspace fallback, safe shared-loader compilation before cache promotion, asynchronous format-1 cache reads, and the compact format-1 cache v2 record with v1 read compatibility.

The atomic nonce operation, automatic resume-ticket fast path, consolidated database authorization, shared format-1 server artifact cache, and worker-based format-2 rekey remain planned. They are not release claims for this version.

## Decisions

The public endpoint set and HTTP methods stay unchanged. There will be no `/api/v10` or new script-delivery version.

The normal v9 handshake remains split between `/api/v9/auth/init` and `/api/v9/auth/start/:session`. The loader runs an anti-tamper check between them, so merging the two requests would remove an existing security boundary.

Returning executions may use the existing `/api/v9/auth/rt` and `/api/v9/auth/rs` routes as a one-request fast path. That path must perform the same live policy checks as a fresh init/start flow. A missing, expired, replayed, or incompatible ticket falls back to the normal handshake.

Format-1 may persist encrypted customer artifacts in the executor workspace. A live authenticated response is still required before the artifact can run. Format-2 remains session- and HWID-bound and must never persist its final re-keyed body.

## Goals

- Reduce warm format-1 startup to a p50 below 500 milliseconds and a p95 below 1.2 seconds after regional nodes are healthy.
- Reduce cold format-1 startup to a p50 below 2 seconds and a p95 below 4 seconds.
- Reduce format-2 startup to a p50 below 2 seconds and a p95 below 5 seconds for representative customer artifacts.
- Preserve key, ban, HWID, concurrency, replay, loader-version, and script-state enforcement.
- Prevent an incompatible or drained auth node from appearing in signed loader configuration.
- Recover automatically when one node becomes incompatible after a bootstrap was issued.
- Support executor workspaces with directory APIs, flat-file APIs, or no filesystem APIs.
- Keep the current endpoint URLs and methods.

## Non-goals

- The cache will not make authorization available offline.
- The loader will not persist plaintext customer code, compiled functions, user keys, session keys, `cdn_key`, re-key keys, WebSocket tokens, nonces, or sealed auth responses.
- Format-2 will not reuse a re-keyed body across sessions.
- WebSocket will not carry the initial executable artifact.
- This work will not change dashboard REST APIs.
- This work will not revive `/api/v9/script/:session` in the startup path.

## Endpoint contract

The following routes remain the complete loader-facing surface:

| Endpoint | Role after this change |
| --- | --- |
| `GET /scripts/v4/loaders/:script_id.lua` | Signed stage-zero bootstrap. It carries the loader artifact identity and compatible auth-node candidates. |
| `GET /scripts/v4/req/luaegisinit.luau?v=:artifact_hash` | Current shared loader. The query value partitions caches but never selects a historical artifact; every origin miss resolves to the latest promoted loader. A workspace hit skips this request. |
| `GET /api/v9/pl` | Format-1 ciphertext fetch on cache miss. It runs in parallel with auth. Format-2 and deferred format-1 rekey skip it. |
| `GET /api/v9/auth/init` | Fresh authorization and pre-session creation. |
| `GET /api/v9/auth/start/:session` | Session activation, binding commit, delivery capability, and format-2 body delivery. |
| `GET /api/v9/auth/rt` | Mint a one-time returning-execution ticket from an authenticated live session. |
| `GET /api/v9/auth/rs` | Consume a one-time ticket and return a live session response, or request a fresh-flow fallback. |
| `GET /api/v9/heartbeat` | HTTP liveness and control fallback. |
| `WS /ws/session/:session_id` | Primary post-handoff liveness and control channel. |
| `GET /server/sync` | Background time and node refresh. It must not block a signed single-node fast path. |
| `GET /system/health` | Machine-readable node health and compatibility contract. |
| `/api/v9/dbg`, `/api/v9/tlog`, `/api/v9/proxy` | Existing diagnostics and runtime services. None may block startup. |

## Startup flows

### Warm format-1

1. Execute the signed stage-zero bootstrap.
2. Read and verify the shared loader from the executor workspace.
3. Start the format-1 ciphertext cache read in a background task.
4. Attempt `/api/v9/auth/rs` when a valid one-time ticket is present.
5. On a resume miss, run `/api/v9/auth/init`, the existing client anti-tamper sweep, and `/api/v9/auth/start/:session`.
6. Join the ciphertext cache task only when execution needs the body.
7. Decrypt and compile after the authenticated response supplies the required capability.

A successful resume and cache hit require one auth request and no artifact request.

### Cold format-1

The loader starts `/api/v9/pl` while fresh authentication runs. Backend encryption must use a build-cached format-1 artifact so a cold request does not read and encrypt the same R2 object again. The loader writes the verified ciphertext to the executor workspace after successful execution.

### Format-2

Format-2 skips `/api/v9/pl`. `/start` or `/rs` returns a fresh session- and HWID-bound reblob. The loader may cache the shared loader and non-sensitive metadata, but it must not persist the format-2 body.

### Filesystemless executor

All cache operations become no-ops. The loader uses the current network flow and must not show a cache-specific failure.

## Backend changes

### Atomic nonce operations

Replace the Redis `INCR` followed by `EXPIRE` sequence with one Lua script. It must set the TTL on first use, increment atomically, enforce the cap, and return a typed result. This removes one Redis round-trip and prevents a counter without an expiry when a command fails halfway through.

Auth retries need an attempt identifier. Each network attempt gets a fresh envelope nonce while retaining the same attempt identifier. If the server completed a request but the response was lost, an identical retry may return the short-lived sealed receipt. Reusing the attempt identifier with a different payload, IP, HWID, key, or script must fail closed.

### `/auth/init`

The authorization decisions should run as one database operation where practical:

- Resolve the script and key.
- Check script and key status.
- Check project and device bans.
- Enforce HWID policy.
- Enforce cloned-key and instance limits.
- Create the pre-session.

The existing 30 millisecond timing floor remains around the full decision to avoid restoring the key-enumeration timing signal.

After the pre-session is created, write the complete row to the regional Redis session store immediately. `/start` must not pay a Redis miss followed by a PostgreSQL read for a session that `/init` just created.

Display-only and analytics fields must not serialize authorization. Discord profile refresh, execution counters, daily-debug sampling, webhook lookups, and similar non-auth work should use cached values or the existing background patterns. Any value used by customer macros must have an explicit stale-value fallback rather than delaying authorization on a remote read.

### `/auth/start`

Activation must preserve the current reset-race ordering. Session activation, binding commit, fingerprint commit, and critical WebSocket metadata should be one transactional operation or a strictly ordered operation with identical failure semantics.

The session row and script row should already be present in local caches. The endpoint must not repeat a database lookup that `/init` completed milliseconds earlier.

Activity metrics remain non-authoritative. Their failure cannot turn a valid authentication into a customer kick. They should run after the activation result is durable.

### Format-1 artifact preparation

When cache mode is enabled, the encrypted format-1 artifact is identical for one script build. Build it once, key it by script ID, obfuscation build, and cache format, then reuse it across `/pl` requests. Explicit script update and obfuscation events must invalidate it.

This cache contains ciphertext only. `/start` or `/rs` still controls the live delivery capability.

### Format-2 rekey

Do not keep hundreds of large session reblobs in a process-local map. Cache the decrypted stable inner artifact per script build in bounded server memory, then perform only the session encryption pass per request. Move large rekey work off the main HTTP and WebSocket event loop when benchmarks show event-loop lag above the target.

Session affinity may improve precompute hit rate, but correctness must not depend on one PM2 worker receiving both requests.

## Returning-execution tickets

The first ticket is minted through the existing `/api/v9/auth/rt` route after a successful start. The loader stores it in the executor workspace only when filesystem operations are available.

The stored record contains the opaque ticket, its version, the deployment namespace, script identity, and expiry. It is encrypted with material derived from the user key and canonical HWID. No server session key or executable body is stored with it.

`/api/v9/auth/rs` must atomically consume the ticket and re-check:

- Ticket age and single-use status.
- Exact script and deployment namespace.
- Current loader compatibility floor.
- Script status and build identity.
- Key status and expiry.
- User, project, and device bans.
- Canonical HWID and executor fingerprint binding.
- Project concurrency rules.
- Current regional compatibility contract.

A successful response rotates the ticket. The loader promotes the new ticket only after it verifies the response. A crash leaves either the previous ticket, which the server has consumed and will reject, or the new verified ticket. Both cases safely fall back to fresh auth.

The fast path stays behind a rollout flag until replay, concurrent redemption, revocation, and cross-region tests pass.

## Executor workspace cache v2

### Capability tiers

| Executor capability | Behavior |
| --- | --- |
| `readfile`, `writefile`, `isfile`, `makefolder`, `isfolder` | Use a namespaced directory cache. |
| `readfile`, `writefile`, `isfile` only | Use flat, hex-only filenames in the workspace root. |
| No reliable filesystem API | Use the network path. |
| `listfiles`, `delfile` also available | Run bounded cleanup after handoff. |

Every filesystem call remains inside `pcall`. A failed capability probe is remembered for the current VM so the loader does not repeat broken calls.

### Record identity

The filename and header bind these values:

- Deployment namespace or origin identity.
- Artifact kind.
- Script ID when applicable.
- Loader or obfuscation build.
- Cache schema version.
- Expected byte length.
- Content digest.

This prevents development and production, two Lua Aegis installations, or two script builds from sharing one cache record.

### Shared loader

The shipped bootstrap enforces minimum and maximum length, compiles fetched bytes before promotion, and retains prior generations. A portable content-digest check remains planned for executors that expose a trusted native hash API; compilation and the signed live bootstrap remain the compatibility fallback.

Cleanup happens after promotion and retains the current and previous generation. Concurrent old and new launches must not delete each other's usable files.

### Format-1 ciphertext

Cache v2 stores the AK1 base64 ciphertext directly with a compact versioned length and corruption-check header. It removes JSON chunking and ASCII85, which previously added workspace I/O and a pure-Lua decode before auth started. The checksum is not a trust boundary; live authentication and authenticated decryption remain mandatory.

The read and decode task starts asynchronously. `/init` must begin without waiting for the filesystem. A bad header, oversized file, digest mismatch, decrypt failure, or compile failure removes that record and allows one network refetch.

Cache v1 remains readable during rollout. New writes use v2. The loader removes v1 only after a valid v2 record has executed successfully.

### Prohibited records

The cache must reject any attempt to persist:

- User or script keys.
- Session envelope keys.
- `cdn_key` or rekey material.
- WebSocket or resume response tokens other than the dedicated encrypted one-time ticket record.
- Request nonces or complete auth responses.
- Format-2 session bodies.
- Decrypted source or compiled functions.
- Session macro values.

## Node compatibility contract

A node is eligible only when it is both healthy and compatible. Process liveness is not enough.

`/system/health` must expose a machine-readable contract containing at least:

- `healthy` as an explicit boolean.
- Drain state.
- Deployment ID.
- Auth protocol contract ID.
- Loader artifact hash.
- Minimum loader version.
- Format-2 and weave delivery floors.
- Database and Redis readiness.
- State or invalidation-stream watermark.
- Server timestamp.

The contract ID is a stable digest of every value that changes whether a loader may authenticate or decode a response. It must change when an auth gate, wire shape, loader floor, rekey format, weave contract, or required state migration changes.

`/server/sync` and bootstrap generation may advertise a node only when:

- `healthy === true`.
- The node is not drained.
- Its contract ID exactly matches the contract selected for the bootstrap.
- Its loader and delivery floors accept the baked loader version.
- Database and Redis checks pass.
- Its state watermark is within the configured maximum lag.

If no regional node passes, the response must contain no regional candidate. It must not re-add drained or incompatible nodes as a convenience fallback. The sealed origin may be used only when it passes the same contract check.

The loader applies a seeded node only after bootstrap HMAC verification. Fallback nodes are ordered server-side; the client does not race unverified health endpoints during the normal path.

## Eliminating false `OUTDATED_LOADER` responses

`OUTDATED_LOADER` remains an enforced response for a genuinely old loader. This work removes only false positives caused by an incompatible regional runtime. The two cases must be separated operationally:

1. The loader is genuinely below the signed minimum version.
2. A selected node runs a contract that disagrees with the signed bootstrap.

Compatible servers may include a non-secret reason code and contract ID for diagnostics, but recovery cannot depend on those optional fields. An old regional runtime will not know how to emit them. The signed bootstrap floor, response host, and sealed-origin confirmation determine the recovery path. The user-facing message remains generic.

When a regional node returns `OUTDATED_LOADER` but the current loader version satisfies the signed bootstrap floor, the loader treats the node as incompatible for the rest of the VM. It retries against the sealed origin with a freshly sealed envelope and nonce. The `/start` confirmation keeps the same pre-session identity and relies on the existing idempotent activation update, so it cannot increment execution state twice. It must never replay a consumed auth envelope.

Only a sealed-origin `OUTDATED_LOADER` response may trigger loader self-heal. Self-heal fetches `/scripts/v4/req/luaegisinit.luau` from the sealed origin with a cache-busting query, verifies its response HMAC and size bounds, then reruns it once. The route always returns the latest promoted loader even when an old `v` value is present. The `/start` self-heal path must never fetch from `__resolved_base_url`; that can be the stale regional node that caused the mismatch. If the current origin artifact still falls below the floor, the loader fails closed with the existing re-execution message and reports the contract mismatch through telemetry.

The `v` query parameter is a cache partition, not an artifact selector. The server does not retain or serve historical loader bodies through this route. Responses must revalidate at the origin often enough that an old stage-zero URL cannot keep a retired loader alive at the edge.

Deployment follows a strict order:

1. Mark a node drained so new bootstraps stop advertising it.
2. Wait for the bootstrap cache and active auth window to drain.
3. Deploy code and migrations.
4. Verify database, Redis, artifact hash, loader floors, and contract ID locally.
5. Run the v9 HTTP self-test against the node.
6. Advertise the node only after the control plane sees consecutive compatible health checks.

Blue-green deployment is preferred for regional auth nodes. A node must automatically drain when its contract diverges or its state watermark exceeds the limit.

## Observability

Every execution should report phase durations, not only total load time:

- Stage-zero fetch or workspace hit.
- Shared-loader verification and compilation.
- Node selection.
- Workspace artifact read and verification.
- `/pl` network time.
- `/init` network and backend time.
- Client proof and anti-tamper time.
- `/start` network and backend time.
- Format-2 rekey and transfer time.
- Decrypt, compile, and handoff time.

Node dashboards must show compatibility contract, deployment ID, drain reason, state lag, Redis health, database health, and counts of false versus genuine outdated-loader responses.

The telemetry schema migration remains additive. Before applying any database migration, run `npm run db:backup` and confirm the generated snapshot directory exists.

## Post-handoff scheduler stability

Real Potassium profiling identified two approximately six-second client stalls after protected-script handoff. The authenticated loader path itself remained fast; the stalls came from speculative native transport work scheduled on the same Roblox VM scheduler.

The start response must advertise a WebSocket token only when the serving runtime has WebSocket upgrades enabled. A loader that receives no token immediately uses the HTTP heartbeat path. It must not probe `WebSocket.connect` against a server that is known to lack the upgrade route because a native executor call may block the client scheduler even when invoked inside `task.spawn`.

Daily debug telemetry must not create a standalone executor HTTP request after handoff. The loader captures the bounded post-handoff sample and queues it for the next authenticated heartbeat. HTTP heartbeats attach the optional snapshot to their existing envelope; an established WebSocket may carry the same bounded payload through its authenticated channel. Failure to deliver diagnostics is non-fatal and never creates a new blocking network operation.

The loader must not force a full `collectgarbage('collect')` after compiling or executing customer code. Sensitive references are released explicitly and the runtime incremental collector owns reclamation. Any future manual collection work requires a measured, bounded step budget outside the startup and handoff windows.

The existing debug progress display remains enabled. Its animation is not a measured bottleneck and must continue to reach `[ Loader Script ] 3 / 3` on successful execution.

## Rollout

### Phase 0: measurement and compatibility guard

- Deploy phase-level telemetry.
- Make `healthy === true` and exact contract matching mandatory.
- Keep US and EU drained until they pass the contract checks.
- Add stale-node, all-drained, and mixed-deployment integration tests.

### Phase 1: loader cache v2

- Ship shared-loader integrity checks and safe promotion.
- Ship flat-file fallback and origin namespace.
- Make format-1 cache reads fully asynchronous.
- Write cache v2 while retaining v1 read compatibility.

### Phase 2: backend hot path

- Replace nonce operations with the atomic Redis script.
- Seed pre-sessions into Redis from `/init`.
- Collapse authorization and activation database operations without changing route contracts.
- Remove non-auth reads and writes from the response path.
- Add bounded format-1 artifact caching and format-2 inner-artifact caching.

### Phase 3: existing resume fast path

- Extend `/rt` and `/rs` with the full live-policy checks and automatic ticket rotation.
- Store the encrypted one-time ticket in the executor workspace.
- Enable for an internal cohort, then a small production cohort.
- Keep fresh init/start as the fallback.

### Phase 4: regional re-entry

- Deploy and verify Singapore first.
- Bring US online after consecutive contract-compatible health checks and latency soak.
- Bring EU online with the same process.
- Automatically drain any node that diverges.

## Rollback

Each phase needs an independent environment flag. Rollback must not require a loader rebuild for backend-only changes.

- Disable cache writes while retaining safe reads.
- Disable automatic resume and use fresh init/start.
- Disable regional advertisement and use the compatible origin.
- Disable format-1 artifact reuse and return to per-request preparation.
- Keep the existing `LUA_AEGIS_CACHE_DISABLE`, `LUA_AEGIS_FMT1_REKEY`, and `LUA_AEGIS_BODY_TRAILER` controls authoritative.

A rollback may make execution slower. It must not select an incompatible node or allow offline execution.

## Test requirements

### Loader and executor tests

- Directory filesystem, flat filesystem, broken filesystem, and no-filesystem fixtures.
- Warm cache performs no shared-loader or format-1 artifact request.
- Truncated, oversized, wrong-digest, cross-origin, and stale-build records never execute.
- A crash during write leaves the previous verified generation usable.
- Concurrent loader generations do not delete each other's files.
- Format-2 never writes a customer artifact.
- A poisoned format-1 record is removed, fetched once, and never compiled after decrypt failure.
- Cached artifacts cannot execute without successful live auth.

### Auth tests

- Fresh init/start preserves every current key, ban, HWID, concurrency, and loader-version decision.
- Session creation is visible in Redis before `/init` returns.
- `/start` does not read PostgreSQL for a session just created by `/init`.
- Atomic nonce consume, limit, expiry, replay, and lost-response retry.
- Resume success, expiry, replay, concurrent redemption, altered payload, HWID mismatch, key revocation, ban, script disable, loader-floor change, and regional mismatch.
- A resume fallback runs fresh init/start without showing a false kick.

### Compatibility tests

- A healthy but stale runtime is never advertised.
- A drained node is never advertised, including when every node is drained.
- A node with failed database or Redis readiness is never advertised.
- A node with a mismatched loader gate, artifact hash, or contract ID is never advertised.
- A stale regional node returning `OUTDATED_LOADER` is quarantined and retried against a compatible signed candidate.
- Any `luaegisinit.luau?v=<old_hash>` origin miss returns the latest promoted loader body, never a historical body.
- A genuinely old loader refreshes the shared artifact and then fails closed if still incompatible.
- Mixed blue-green deployments never route a bootstrap to the wrong contract.

### Performance tests

- Simulated 20, 100, and 250 millisecond RTTs with independent `/pl`, `/init`, and `/start` delays.
- Cold cache, warm cache v1, warm cache v2, and no-filesystem runs at 50, 120, 250, and 500 KB.
- Real obfuscated shared-loader artifact rather than only the plain template.
- Backend p50, p95, and p99 for each authorization group.
- Event-loop lag during concurrent format-2 rekeys.
- A real Potassium run with debug mode enabled has no post-handoff sample gap above 250 milliseconds.
- WebSocket-disabled servers return no WebSocket token and start HTTP heartbeat without a speculative connection attempt.
- The daily debug snapshot is delivered through an existing heartbeat transport without a standalone `/api/v9/dbg` request.
- Protected-script handoff does not invoke a full garbage collection.

## Completion gates

- `npm run loader-safe` passes.
- The loader benchmark and attack matrix pass.
- The v9 HTTP self-test passes against every advertised region.
- TypeScript type-check and package tests pass.
- Security review finds no new offline path, replay path, stale-node path, or key persistence.
- Code review confirms every route and wire shape remains compatible with v9 clients.
- US and EU stay drained until the exact production build passes the compatibility suite.
- Production telemetry meets the latency targets for seven consecutive days without an increase in auth failures or genuine outdated-loader responses.

## Files expected to change during implementation

Loader and delivery:

- `core/loader/loader.template.lua`
- `core/loader/build_bootstrap.ts`
- `controller/v4/v4.loader_serve.controller.ts`
- `controller/v9/v9.preload.controller.ts`
- `controller/v9/_v9_rekey.ts`
- `controller/v9/_v9_precompute.ts`

Auth and state:

- `controller/v9/_v9_envelope.ts`
- `controller/v9/v9.auth_init.controller.ts`
- `controller/v9/v9.auth_start.controller.ts`
- `controller/v9/v9.rt.controller.ts`
- `controller/v9/v9.rs.controller.ts`
- `core/security/session_store.ts`
- `core/security/resume_token.ts`
- Relevant DAL and Redis cache modules

Routing and operations:

- `/server/sync` controller and node-selection helpers
- `/system/health` controller
- Deployment health and drain scripts
- Loader benchmark and v9 integration tests

The implemented files above are covered by the release verification matrix. The remaining phase 2 and phase 3 files should not be changed until their transaction and replay semantics receive a separate review.
