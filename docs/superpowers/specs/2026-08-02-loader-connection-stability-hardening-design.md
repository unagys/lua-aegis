# Loader connection stability hardening design

Date: 2026-08-02

Status: Approved design, pending written-spec review

Scope: Lua Aegis v9 post-handoff liveness, WebSocket and HTTP heartbeat recovery, deployment continuity, observability, and executor E2E validation

## Summary

Lua Aegis currently keeps a live loader session through either a WebSocket or a periodic authenticated HTTP heartbeat. The normal path is healthy, but several independent faults can turn a recoverable interruption into a fatal `Connection Lost` result. The most important faults are a WebSocket replacement race, stale client callbacks, host pinning after authentication, short retry-count termination, ambiguous infrastructure errors, process-wide WebSocket interruption during deployment, and heartbeat logging that amplifies Redis traffic.

The selected design replaces retry-count termination with a signed security lease and one explicit connection state machine. The loader may move between WebSocket, HTTP, and compatible signed nodes while its lease remains valid. A terminal authenticated server decision still stops the session immediately. A transport failure, timeout, or dependency outage cannot extend access, but it also cannot falsely revoke a valid session before the last authenticated lease expires.

The first release remains PostgreSQL-authoritative. It does not introduce regional Redis-authoritative sessions or active-active regional writes. Those changes remain a later scaling project after the connection state machine, deployment path, and production telemetry are proven in Singapore.

## Evidence behind this design

The design follows a read-only audit of the loader, v9 heartbeat controller, session cache and DAL, WebSocket server and registry, PM2 process definition, deployment script, public node contracts, remote session aggregates, local Redis diagnostics, automated tests, and the real Roblox MCP harness.

The audit confirmed these failure modes:

1. A replaced WebSocket can close after its replacement is registered. The old close handler deletes the healthy replacement because unregistering is keyed only by session ID.
2. Loader `OnMessage` callbacks do not check their socket generation. A stale socket may renew the shared liveness timestamp, send through the current global socket, or deliver a stale message or kick.
3. A returned WebSocket object is marked active before its message signal and first authenticated server frame are validated. HTTP heartbeat suppression can therefore begin for a half-open or unusable socket.
4. The HTTP heartbeat remains pinned to the node selected during startup. It does not fail over to the sealed origin or another signed compatible node after handoff.
5. Three transport failures produce `Connection Lost` even if the server-side session lease still has valid time remaining.
6. The executor request timeout wraps a native request in an uncancellable worker. Repeated timeouts can leave abandoned threads when the native request never returns.
7. A transient script lookup failure is treated as authoritative script disablement. Nonce backend failure is indistinguishable from replay, and a refresh failure can become an untyped 500 response.
8. WebSocket pings and pongs are written to the detailed Redis message log despite comments stating that they are excluded.
9. The WebSocket tick has no overlap guard. Slow session refreshes can overlap, and pending outbound messages are drained before send success is known.
10. PM2 currently supervises an `npm` wrapper in single-process fork mode. Reload terminates every live WebSocket. The in-process socket registry and rate limiter also prevent a safe one-line switch to cluster mode.
11. Only the Singapore auth node currently advertises the required loader compatibility contract. US and EU are alive but correctly drained as incompatible, leaving a single compatible region.
12. Existing E2E coverage proves startup and one heartbeat, but it does not exercise reconnect replacement, half-open sockets, deploy drain, node loss, Redis or PostgreSQL outages, long executor hangs, or multi-hour stability.

## Goals

- Prevent false `Connection Lost` termination during recoverable network, dependency, node, and deployment interruptions.
- Preserve immediate authenticated revocation for expired, banned, disabled, frozen, refunded, or owner-terminated sessions.
- Keep offline authorization strictly bounded by a server-issued signed lease.
- Guarantee that only one current WebSocket generation can mutate loader or server connection state.
- Recover from a failed selected node by trying the sealed origin and other signed compatible nodes.
- Avoid overlapping heartbeat requests and unbounded abandoned executor request workers.
- Stop heartbeat telemetry from becoming a material source of Redis load.
- Make deployment drain existing WebSockets instead of terminating them all at once.
- Produce production-safe metrics that distinguish transport failure, dependency failure, terminal policy decisions, node incompatibility, and client runtime failure.
- Validate the result through deterministic tests, real executor MCP tests, controlled fault injection, deployment drills, and sustained soak runs.

## Non-goals

- Indefinite offline execution.
- Suppressing a verified server revocation until the lease expires.
- Replacing v9 or changing the initial `/init` and `/start` security boundary.
- Making Redis authoritative for regional sessions in the first release.
- Enabling US or EU traffic before their runtime, loader contract, dependencies, and state watermark pass compatibility checks.
- Moving the initial script artifact over WebSocket.
- Treating a successful 60-second health probe as availability proof.
- Adding database schema changes to the first implementation slice.

## Safety invariants

1. A lease may be extended only by a response or frame authenticated with the current session envelope key.
2. An unauthenticated `503`, timeout, DNS error, TLS error, decode failure, or executor exception never extends a lease.
3. An authenticated terminal decision overrides any remaining lease and stops the session immediately.
4. A retry must use a fresh envelope nonce. A consumed request token is never replayed across hosts.
5. A host is eligible only when it came from the signed bootstrap or is the sealed origin and its compatibility contract matches.
6. Only the current WebSocket object and generation may update liveness, send a pong, deliver a message, deliver a kick, or unregister the session.
7. A connection is not `ws_active` until its handlers are attached and it receives a valid authenticated readiness or ping frame.
8. At most one HTTP heartbeat attempt is considered live for a session at a time.
9. Detailed logs never store heartbeat ping or pong frames, raw session keys, raw WebSocket tokens, raw customer keys, or full request envelopes.
10. A deploy cannot advertise a new process until its health, compatibility contract, database readiness, Redis readiness, loader self-test, and state watermark pass.

## Connection state machine

The loader will use one state machine instead of loosely coupled WebSocket and HTTP loops.

| State | Meaning | Allowed transitions |
| --- | --- | --- |
| `starting` | Session was activated, but no post-handoff lease has been confirmed | `http_probe`, `ws_connecting`, `terminal` |
| `ws_connecting` | A candidate socket is being created and wired | `ws_active`, `http_probe`, `degraded`, `terminal` |
| `ws_active` | The current generation received an authenticated server frame | `ws_connecting`, `http_probe`, `degraded`, `terminal` |
| `http_probe` | One authenticated HTTP heartbeat is in flight | `healthy`, `degraded`, `terminal` |
| `healthy` | A valid HTTP response renewed the lease | `ws_connecting`, `http_probe`, `degraded`, `terminal` |
| `degraded` | No transport is currently healthy, but the signed lease remains valid | `ws_connecting`, `http_probe`, `lease_expired`, `terminal` |
| `lease_expired` | The last authenticated lease has elapsed | `terminal` |
| `terminal` | The loader stops all connection work and applies the selected user outcome | None |

State mutation is serialized through one transition function. Timers, callbacks, and request completions submit events; they do not edit shared flags directly. Every asynchronous event carries the connection generation and attempt ID that created it. Late events are ignored.

## Signed lease contract

### Lease duration

The initial implementation uses the existing active heartbeat extension window as the maximum lease duration: 360 seconds. A successful start may issue a shorter first lease matching the current first-heartbeat tolerance. The server remains the source of the duration and absolute server expiry.

The client stores:

- `lease_until_s`: server-time expiry from the latest authenticated response.
- `lease_received_at`: local monotonic receipt time when available.
- `lease_source`: `start`, `http`, or `ws` for diagnostics.
- `lease_sequence`: a non-decreasing value derived from the persisted lease expiry, used to reject older frames without adding a new database column.

The loader uses the signed server clock offset established during bootstrap. It also keeps a monotonic elapsed-time fallback so a local wall-clock jump cannot lengthen a lease.

Concurrent renewal paths must not shorten the persisted expiry. The server returns a lease no earlier than the current persisted expiry, and the client retains the highest authenticated sequence it has accepted.

### HTTP renewal

A successful heartbeat returns an authenticated body containing:

```json
{
  "__status": "ok",
  "__lease_until": 1785660000,
  "__lease_sequence": 42,
  "__retry_after_ms": 30000,
  "__messages": []
}
```

`__lease_until` is computed directly as server time plus the approved extension. It must not be copied from a cached session row whose embedded `expires_at` may be stale under refresh throttling.

### WebSocket renewal

The server sends an authenticated `ready` frame immediately after registration, then authenticated `ping` frames on the normal cadence. Lease fields live inside the authenticated frame payload. A missing or invalid frame MAC may remain readable for legacy UI compatibility during rollout, but it cannot activate WebSocket ownership or renew the lease.

The loader replies with a pong tied to the current generation. Ping and pong frames are excluded from detailed message logs.

### Retryable and terminal outcomes

Failures are divided into three classes:

| Class | Examples | Client behavior |
| --- | --- | --- |
| Transport | Timeout, connection reset, DNS, TLS, malformed body, executor exception | Keep the existing lease, rotate transport or host, apply bounded backoff |
| Retryable infrastructure | Session backend unavailable, script lookup unavailable, nonce backend unavailable, refresh unavailable, overloaded process | Keep the existing lease, respect retry hint, do not present a policy kick |
| Terminal policy | Expired session, revoked key, disabled script, ban, owner shutdown, verified replay, incompatible loader | Stop immediately using the authenticated reason |

An infrastructure path must never manufacture a terminal policy result. Backend helpers that currently return `null` or `false` for both absence and error will return typed results such as `found`, `missing`, and `unavailable`, or `accepted`, `replay`, and `unavailable`.

## WebSocket correctness

### Server registry identity

`unregister_socket` accepts the exact socket or generation. It deletes the registry entry only when the current entry still matches. Closing an old replaced socket cannot remove its replacement.

The registry entry contains:

- Socket object.
- Connection generation.
- Session encryption key.
- Envelope key.
- Last authenticated pong time.
- Deployment ID.
- Drain state.

All registry operations that act on a socket verify its identity first.

### Loader generation guards

Every `OnMessage`, `OnClose`, watchdog, debug-send, and reconnect callback checks both the captured generation and exact socket object. A stale callback returns without touching shared state.

The watchdog closes the stale socket before scheduling a replacement. It cannot merely mark it inactive.

### Tick serialization

The server tick uses a single-flight guard. One slow refresh cannot overlap the next interval. Refresh, session read, outbound delivery, and scheduled shutdown use explicit ordering.

Outbound messages are acknowledged only after a successful send. A failed send leaves the message available for HTTP fallback or the next WebSocket generation.

## Host failover and circuit breaking

The loader retains the signed compatible candidate list from bootstrap, plus the sealed origin. Post-handoff recovery uses that list.

For each host, the loader tracks consecutive failures, quarantine expiry, contract identity, and the last successful authenticated response. After two consecutive transport or compatibility failures, the host is quarantined for 60 seconds. Repeated failure increases the quarantine with bounded jitter up to five minutes.

Recovery order is:

1. Current host if it is not quarantined.
2. Sealed origin if different and eligible.
3. Remaining signed compatible candidates in server-provided order.

Each host attempt receives a freshly sealed request and nonce. At most one HTTP attempt is active. Success resets that host's breaker and makes it the preferred session host. A terminal authenticated result stops rotation.

An incompatible-loader response from a regional candidate is not terminal by itself. It becomes terminal only after authenticated confirmation from the sealed origin, matching the existing compatibility-recovery contract.

If the future regional Redis-authoritative design makes an existing session unavailable on another region, the server returns an authenticated `reauth_required` result. The loader may then use the existing resume or fresh-auth flow. That behavior is not needed for the first PostgreSQL-authoritative release.

## Executor request containment

Executor HTTP APIs do not provide a universal cancellation contract. The loader therefore cannot pretend that `task.spawn` plus `task.wait` cancels a native request.

The implementation will:

- Probe supported request timeout fields on the real executor MCP before relying on them.
- Prefer a verified native timeout when the executor honors it.
- Allow only one live worker per HTTP lane when native cancellation is unavailable.
- Mark an over-deadline worker abandoned without spawning an unbounded series of replacements on the same lane.
- Continue through WebSocket or another verified request primitive when available.
- End at lease expiry when every usable primitive is stuck. It will not leak unlimited workers to preserve a session.

Executor-specific behavior is recorded as capability telemetry, not inferred from the executor name alone.

## Deployment continuity

### Immediate process correction

PM2 must supervise the actual Node runtime instead of an `npm` wrapper. Signal delivery, memory enforcement, process identity, and exit ownership must apply to the process that owns the HTTP and WebSocket listeners.

Cluster mode is not enabled until process-local state is removed or routed correctly. The current WebSocket registry, runtime metrics, and rate limiter are process-local.

### Blue-green deployment

The target deployment starts the new release on an inactive port, verifies readiness, and switches the reverse proxy only after all gates pass. The old process enters drain mode instead of terminating immediately.

During drain:

1. New HTTP and WebSocket upgrades go to the new process.
2. The old process sends a signed `drain` frame with deployment identity and retry guidance.
3. The loader establishes a new authenticated transport before releasing the old socket when possible.
4. The old process stops after its socket count reaches zero or the bounded drain deadline expires.
5. The drain deadline is at least one full lease window. Rollback keeps the previous build and proxy target available.

Readiness requires the expected deployment ID, exact loader contract, database readiness, Redis readiness, safe Redis configuration, loader HTTP self-test, and acceptable state watermark.

## Load and noisy-neighbor protection

Heartbeat admission cannot use a strict per-IP limit because many legitimate Roblox clients share datacenter egress. Protection is scoped to authenticated session and project identities.

- Duplicate concurrent heartbeat attempts for one session are coalesced or rejected as retryable.
- Backend refresh work has a bounded concurrency pool so one high-volume project cannot exhaust the process.
- Project and user activity are measured through privacy-safe aggregates.
- Existing instance limits remain product policy, not an infrastructure capacity control.
- Concurrency checks stop failing open. An unavailable count returns retryable for new authentication when the setting is enabled.
- PostgreSQL refresh throttling remains dark until the lease response no longer depends on a cached row's embedded expiry and purge safety has dedicated tests.

## Observability

Production telemetry records state transitions and outcomes, not every heartbeat frame.

Required counters and histograms include:

- Sessions by connection state and transport.
- Lease headroom at renewal and termination.
- WebSocket connects, replacements, stale callback drops, and identity-safe unregister misses.
- HTTP failures by class, executor capability, host, and endpoint.
- Host quarantine and failover success.
- Retryable infrastructure results by dependency.
- Terminal results by authenticated policy reason.
- Heartbeat latency, refresh latency, event-loop lag, Redis latency, PostgreSQL latency, and active request count.
- Deploy drain duration, sockets migrated, forced closes, and post-deploy reconnect latency.
- Per-project traffic share using opaque project identifiers in operator-only views.

Raw customer keys, session keys, tokens, nonces, payloads, and identifying network data are excluded. Detailed WebSocket logs retain only user messages, kicks, lifecycle changes, and sanitized diagnostics.

## Rollout phases

### Phase 0: Correctness and observability

- Add identity-aware WebSocket unregistering.
- Guard every loader socket callback by generation and exact socket.
- Require an authenticated first frame before WebSocket ownership suppresses HTTP.
- Close stale sockets during watchdog recovery.
- Add single-flight tick and heartbeat guards.
- Stop detailed ping and pong logging.
- Preserve outbound messages until send acknowledgement.
- Add typed infrastructure failure results.
- Add transition and lease telemetry behind privacy guards.

### Phase 1: Lease and failover

- Add signed lease fields to start, HTTP heartbeat, and WebSocket readiness or ping frames.
- Implement the serialized loader connection state machine.
- Add host circuit breaking and signed candidate failover.
- Add executor request containment and capability recording.
- Keep all new behavior behind independent server and loader rollout flags.

### Phase 2: Deployment continuity and capacity

- Supervise the real Node process.
- Implement blue-green readiness, proxy switch, drain frames, and rollback.
- Add authenticated-session admission control and backend concurrency pools.
- Enable safe refresh throttling only after bounded-drift and purge tests pass.

### Phase 3: Regional recovery

- Upgrade US and EU to the exact production contract.
- Run node-local self-tests and state-watermark checks.
- Canary one region at a time.
- Keep automatic draining on any contract, dependency, or state-lag divergence.

This phase does not make Redis regionally authoritative. That remains a separate reviewed design.

## Test strategy

### Report-driven priority adjustment

The 2026-08-01 operator report changes the order of work, but not the selected architecture. It recorded 65,218 successful executions from 71,175 attempts, or 91.6 percent. Most recorded failures were artifact or envelope consistency failures: 3,400 outdated-loader outcomes and 2,003 stale-envelope outcomes. Those two classes account for 90.7 percent of recorded loader failures.

The latency sample contained 9,794 runs. Median load time was 3.21 seconds, p95 was 17.68 seconds, and p99 was 37.22 seconds. The two authentication round trips accounted for about 3.0 seconds of the 5.85-second average. This makes artifact consistency and connection correctness the first release gate. Authentication latency remains the next optimization target once the customer path is deterministic.

WebSocket telemetry recorded 43,546 abnormal `1006` closures. A `1006` code does not prove a product defect by itself, but its volume makes automatic fallback and recovery mandatory. The local executor gate must therefore prove WebSocket loss, HTTP fallback, and WebSocket recovery as one uninterrupted customer session.

The host had enough CPU and memory headroom during the report window, but it had no swap and the Node process held about 2.2 GB RSS. The first code slice will add liveness and latency evidence before tuning process memory. Memory alerts and a small swap safety margin belong to the deployment work, not the loader correctness patch.

This evidence sets the implementation order:

1. Prove source, obfuscated artifact, bootstrap identity, and minimum-version coherence.
2. Fix false terminal outcomes and transport recovery.
3. Measure authentication spans and executor HTTP behavior before changing the auth protocol.
4. Harden process supervision, drain behavior, and memory alerts.
5. Run the six-hour release soak only after the earlier gates pass.

### Local customer-path executor gate

The local executor test uses a production contract on a development machine. `localhost` describes where the server runs; it does not permit development loader behavior.

The test server owns port 3000. Roblox reaches it through the machine's LAN address, currently `http://192.168.1.9:3000`. The server runs with `NODE_ENV=production`, WebSocket upgrades enabled, and explicit local URL variables. The executor calls the normal `/scripts/v4/loaders/:script_id.lua` route. The request never carries `dev=1`, an operator token, or a direct template URL.

#### Fresh artifact build

A test-only build driver creates the artifact from the current `loader.template.lua`. It does not modify the production `build_loader.ts` rule that hardcodes `https://luaegis.net`.

The driver performs these steps:

1. Run the strict loader safety guard.
2. Substitute the LAN origin, the local bootstrap-secret derivatives, and a fresh loader version.
3. Submit the patched source to Luraph with the attested `balanced-v1` loader profile: Luau target, Level 3 optimization, dynamic environment support, no intense VM structure, and no VM compression.
4. Prefer the VPS-backed Luraph worker. If its SSH endpoint is unavailable, call the same Luraph provider directly with the already-configured local credential. The API key must stay in environment state and must never appear in command arguments, logs, artifacts, or reports.
5. Validate the returned body for size, branding, unresolved placeholders, plain-template markers, and expected obfuscator structure.
6. Write the test artifact atomically to the gitignored local live slot. Do not update the production minimum-version gate, publish the build, or sync it to an edge node.

The build records source, SDK, bootstrap, and artifact SHA-256 values. It records no source body, API key, bootstrap secret, user key, session key, WebSocket token, or request envelope.

#### Pre-execution proof

The test fails before MCP execution unless all of these checks pass:

- The local application, not another process, owns port 3000.
- The normal loader URL returns a signed stage-zero bootstrap.
- The bootstrap selects `/scripts/v4/req/luaegisinit.luau`, not `luaegisdev.luau`.
- The served init body is byte-identical to the fresh local obfuscated artifact.
- The body contains no unresolved loader placeholder and does not match the plain template hash.
- The server's reported artifact identity and the bootstrap cache identity match the fresh artifact.
- The Roblox MCP has exactly one intended connected client before the run starts.

#### Executor sequence

The MCP sends the same entry form a customer uses: a disposable `script_key` plus `loadstring(game:HttpGet(normal_loader_url))()`. Fixture creation and evidence collection may be automated, but the executed loader cannot use a harness-only source path, injected bootstrap body, development token, or direct template.

The sequence has four gates:

1. One smoke run proves the normal bootstrap, fresh obfuscated init, v9 authentication, protected script delivery, and clean completion.
2. Ten sequential runs mix cold and warm executor cache states. Every run uses a disposable key and the same public entry shape.
3. A 30-minute live session forces WebSocket loss, observes authenticated HTTP fallback, and requires WebSocket recovery without manual reinjection or a false terminal result.
4. A rejoin and two consecutive teleports use the executor continuation aliases in order: `queue_on_teleport`, `queueonteleport`, then `syn.queue_on_teleport`. Each continuation re-arms itself before the next transition.

The SDK key-handoff regression runs through the public SDK entry and the same normal loader URL. It may observe the existing customer reproduction file, but it must not edit that file or replace the loader with its source.

#### Evidence and acceptance

Evidence is collected from the MCP console, sanitized server logs, session rows, WebSocket lifecycle aggregates, and phase timings. Customer keys and session credentials are reduced to short one-way hashes when correlation is necessary.

The gate passes only when:

- Every executed init body matches the fresh obfuscated artifact.
- No run reaches the plain template or development loader route.
- Direct-loader and SDK entry paths both complete.
- No recoverable fault produces `Connection Lost` while authenticated lease headroom remains.
- WebSocket loss reaches HTTP fallback and returns to WebSocket without manual execution.
- Rejoin and both teleports resume from the queued continuation.
- No scheduler gap exceeds 250 milliseconds during the short functional runs.
- Warm-load p95 is below five seconds, with init and start spans reported separately.
- The test leaves no disposable active session, reusable key, raw token, or test-only server process behind.

This local gate is release evidence, not production evidence. BRY-81 still requires the controlled production-compatible six-hour soak before rollout.

### Deterministic tests

- Old socket closes after its replacement registers.
- Old socket sends a late message, ping, kick, and close event.
- A WebSocket object lacks a usable message signal.
- First authenticated WebSocket frame is delayed beyond one HTTP interval.
- Server tick takes longer than its interval.
- Outbound send fails after dequeue.
- Script lookup, nonce consumption, session read, and session refresh each return unavailable.
- Retryable responses do not extend the lease unless authenticated.
- Lease sequences arrive out of order.
- Local wall clock moves backward or forward.
- Current node fails while sealed origin remains healthy.
- Every host fails until just before and just after lease expiry.

### Integration and chaos tests

- Restart the active Singapore process during at least 1,000 simulated sessions.
- Deploy a new compatible build while WebSockets and HTTP sessions are active.
- Introduce Redis latency, Redis restart, PostgreSQL timeout, DNS failure, TLS reset, HTTP 503, delayed body, malformed body, and half-open WebSocket behavior.
- Concentrate at least 75 percent of traffic in one project or test identity.
- Verify that explicit revoke, disable, ban, and owner shutdown remain immediate.
- Verify that a six-minute total dependency outage cannot extend authorization beyond the last signed lease.
- Measure process memory, executor worker count, event-loop lag, Redis operations, PostgreSQL writes, and reconnect latency throughout the run.

### Real executor MCP tests

The real executor suite uses the connected Roblox executor MCP, not only the desktop Luau harness. The test runner stores continuation state in `getgenv()` and a bounded workspace file when available.

Before any intentional rejoin or teleport, the injected test script resolves the executor continuation capability in this order:

1. `queue_on_teleport`
2. `queueonteleport`
3. `syn.queue_on_teleport`

It queues a small continuation stub before requesting rejoin. The stub reloads only the scoped E2E runner from an exact approved test origin, restores the test run ID, and resumes from the next checkpoint. It never embeds production credentials or reusable customer keys.

The MCP suite covers:

- Initial load and 30-minute healthy baseline.
- WebSocket disconnect and recovery.
- HTTP fallback and return to WebSocket.
- Selected-node failure and sealed-origin failover.
- Intentional rejoin with queued continuation.
- Two consecutive teleports with continuation re-armed after each join.
- Owner shutdown and script disable terminal behavior.
- Network loss shorter than the lease and loss longer than the lease.
- A sustained soak of at least six hours after all fault scenarios pass.

### Acceptance criteria

- Zero false terminal outcomes in deterministic and controlled chaos scenarios whose outage duration stays within the signed lease.
- Zero stale WebSocket callbacks that mutate current connection state.
- Zero healthy replacement sockets removed by an older close or error event.
- Zero overlapping heartbeat or server tick operations per session.
- Zero ping or pong entries in the detailed Redis message log.
- No unbounded growth in executor request workers, Node timers, WebSocket registry entries, Redis keys, or process memory.
- Authenticated revocation remains immediate on WebSocket and no slower than the next successful HTTP heartbeat on fallback.
- A total outage cannot preserve execution beyond the signed lease.
- Deployment causes no mass `Connection Lost` result. Reconnect p95 is below 60 seconds and remains inside lease headroom.
- The real executor completes the rejoin and two-teleport continuation scenarios without manual script reinjection.
- The final six-hour soak has no false fatal transition, memory growth trend, or unexplained session expiry.

## Rollback

Every behavior ships behind independent flags:

- Server lease fields.
- WebSocket authenticated readiness.
- Loader lease state machine.
- Host failover.
- Typed retryable responses.
- Deployment drain.
- Session refresh throttle.

The server remains backward compatible while old loaders exist. Rollback disables the new client decision logic first, keeps additive response fields harmless, and routes traffic to the previous blue-green target. No destructive database rollback is required.

## Security review notes

- A lease bounds availability tolerance without creating indefinite offline access.
- Unauthenticated errors can delay retries but cannot renew authorization.
- WebSocket lease renewal requires a valid frame MAC. Legacy no-MAC frames do not extend access.
- Candidate failover remains restricted to signed Lua Aegis hosts with an exact compatibility contract.
- Fresh nonces prevent cross-host retry from weakening replay protection.
- Typed nonce unavailability preserves fail-closed security while avoiding a false replay accusation.
- Detailed telemetry remains privacy-safe and excludes credentials.
- E2E fixture keys and WebSocket tokens must be redacted before artifact persistence. The artifact directory must be ignored or the stored evidence must contain only sanitized values.

## Dependencies

- Exact production loader contract on every advertised node.
- Production Redis health and persistence visibility.
- Reverse proxy support for two upstream ports and atomic target switching.
- A connected Roblox executor MCP with script execution and console retrieval.
- A scoped, disposable E2E fixture and cleanup path.

## Current progress

Completed:

- Read-only source audit across loader, server, WebSocket registry, session storage, deployment, telemetry, and tests.
- Public compatibility probe of apex, Singapore, US, and EU nodes.
- Short 60-second apex and Singapore health soak with no failed samples.
- Remote session aggregate review showing high active load and concentrated traffic.
- Root-cause matrix and architecture selection.
- Daily-report evidence mapped to the implementation order and release gates.
- Local customer-path E2E design approved, including the direct Luraph-provider fallback.
- Port 3000 released for the isolated Lua Aegis test server.

In progress:

- Written design review.
- Luraph provider connectivity preflight.
- Executor MCP baseline validation through the normal customer route.

Not started:

- Production code changes.
- Fault-injection implementation.
- Blue-green deployment changes.
- Long-running executor soak.

## Review gate

Implementation planning begins only after this written specification is reviewed. Production rollout begins only after the deterministic suite, executor MCP scenarios, security review, code review, rollback drill, and soak acceptance criteria pass.
