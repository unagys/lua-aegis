# A7MC update broker contract

The release workflow reserves identities before building, uploads through short-lived R2 grants, and asks the backend to publish an owner canary. Runtime auth still resolves an existing eligible core. This broker must never import a DEK, register a core, or activate a core.

This document records the client contract at `e62ea9c34cfc34c751b0c8efa8fcf55c297ea64d`. The OIDC verifier, private broker endpoints, additive migration149, storage grants, immutable publication and delegated manifest signing are implemented. Update delivery, deployment provisioning and native canary acceptance remain unfinished. No production migration or release has run.

## Workflow authorization

Only `bimoraa/a7omic-external` (repository ID `1338450397`, owner ID `139134194`) may publish. The direct workflow is `.github/workflows/a7mc_update_release.yml` on `refs/heads/main`, in environment `a7mc-release`. Its event is `push`; release jobs run on GitHub-hosted runners. Reusable workflow claims are rejected until a separate explicit policy supports them. GitHub documents `job_workflow_ref` and `job_workflow_sha` as reusable-workflow-only claims. [OIDC claims](https://docs.github.com/en/actions/reference/security/oidc)

Construct `a7mc_create_release_oidc_verifier` once from server configuration:

- `audience`: exactly the workflow's `LUAEGIS_RELEASE_OIDC_AUDIENCE` variable.
- `allowed_workflow_shas`: reviewed full commit SHAs. Empty lists reject all releases. Do not replace this with a lookup that automatically trusts the current main commit.
- `github_read_token`: a server-side read credential for the private repository, with Actions and repository administration/environment read permissions needed by the provenance requests. Never send this credential to a workflow or store it in a release row.

The returned verifier accepts the JWT and expected `{ source_sha, run_id, run_attempt }`, then returns the authenticated principal. The expected fields must match the release body or an existing reservation. It verifies RS256 with the fixed GitHub JWKS endpoint, issuer, audience, repository IDs and names, environment subject, branch, workflow, source SHA, run, and attempt. It requires `iat`, `nbf`, `exp`, and `jti`, with token age at most 300 seconds and lifetime at most 600 seconds. Both exact default subject formats are accepted because GitHub now supports immutable IDs in subjects; identity claims remain mandatory in both cases.

GitHub API provenance independently checks the exact run attempt and SHA, workflow path, same head repository, `push` event, and an active run. It also requires protected main and an environment deployment policy restricted to protected branches. Fetches use fixed GitHub URLs, no redirects, a five-second timeout, and bounded response bodies. Verification failures return a generic error without exposing JWTs or upstream details. [Workflow run API](https://docs.github.com/en/rest/actions/workflow-runs)

Store the authenticated repository/run/attempt/source, operation, idempotency key, and canonical request hash in the same transaction as the mutation. Identical retries return the original receipt. A reused key with a changed body must fail. Do not make `jti` single-use: the client deliberately reuses one JWT for related requests in the same job. Token verification does not replace the persistent operation ledger.

## CI endpoints

All three are POST requests to `https://api.luaegis.net/api/internal/a7mc/update/`. The client uses `Content-Type: application/json`, `Accept: application/json`, `Authorization: Bearer <OIDC JWT>`, and an `Idempotency-Key` header. It rejects redirects and unexpected properties. These private broker contracts use exact top-level objects, so adding the normal dashboard envelope would break the existing client. Keep the contract exception confined to these routes.

`reserve` request fields:

```text
schema = a7mc-update-reserve/1
purpose = app | bootstrapper
script_id
semver
version_label
build_id
core_build_id_or_empty
source_sha
min_bootstrap_semver
publisher_policy = free
runtime_auth_release_id_or_empty = empty
runtime_auth_build_id_or_empty
```

App build ID is `a7mc-app-<full source SHA>-<run ID>`; bootstrapper build ID is `a7mc-bootstrapper-<full source SHA>-<run ID>`. Version label is `version-<first 16 source SHA characters>`. The app's runtime auth build equals its core build. Bootstrapper core/runtime fields are empty. The app reservation resolves an already active compatible core and returns that core's auth release ID. The bootstrapper reservation creates a purpose-specific auth identity without a core or DEK.

The exact reserve response is `{ schema, status: "reserved", release_id, auth_release_id_or_empty, deployment_reservation_id, build_id }`. All identities are canonical lowercase UUID v4. Each reservation's three IDs must differ; the app and bootstrapper reservation together must contain six different IDs. Idempotency key is `<repository>:<run ID>:<attempt>:reserve:<purpose>`.

`upload` request fields are `{ schema: "a7mc-update-upload/1", release_id, artifact_id, kind, size_dec, sha256_b64url, signer_spki_b64url_or_empty }`. The artifact ID is UUID v5 using the release UUID as namespace and ASCII kind as name. App kinds are `app_exe` and `app_core`; bootstrapper kind is `bootstrapper_exe`. The signer field is empty under policy `free`.

The exact grant response is `{ schema, status: "granted", grant_id, method: "PUT", upload_url, required_headers, expires_at_dec }`. `required_headers` contains exactly `content-type: application/octet-stream` and `x-amz-meta-sha256: <lowercase SHA-256 hex>`. Expiry is future and at most 300 seconds away. The URL must use HTTPS on the configured private R2 upload host, with no redirects. Idempotency key is `<repository>:<run ID>:<attempt>:grant:<kind>`.

Bind each grant to reservation, principal, immutable staging key, kind, size, digest, and signer policy. At finalize, read and hash the actual stored bytes; user-provided object metadata is insufficient. Copy verified bytes to a server-owned immutable final key before activating the deployment. A still-valid staging upload grant must not let a later PUT replace published bytes. Stream and cap all reads. Client size limits are 512 MiB app EXE, 16 MiB encrypted core, and 1 through 10 MiB bootstrapper EXE. The uploaded core must match the already eligible core record.

`finalize` request fields are `{ schema: "a7mc-update-finalize/1", release_id, deployment_reservation_id, artifact_grant_ids, fallback_deployment_id_or_empty: "" }`. The bootstrapper is finalized before the app. Idempotency key is `<repository>:<run ID>:<attempt>:finalize:<purpose>`.

The exact finalize response fields are:

```text
schema = a7mc-update-finalize/1
status = owner
purpose
release_id
auth_release_id_or_empty
deployment_id
deployment_seq_dec
manifest_raw_b64
manifest_sha256_b64
manifest_kid
manifest_sig_b64
delegation_raw_b64
delegation_root_kid
delegation_root_sig_b64
```

Despite the `_b64` names, these fields use canonical unpadded base64url. The response carries the immutable manifest bytes and signatures, not arbitrary JSON to be reserialized by the caller. Finalize must atomically allocate a monotonically increasing deployment sequence within its purpose, persist signed evidence, and expose only an owner canary. Public promotion needs separate validated canary gates.

## Manifest and delegation bytes

All arrays are compact canonical JSON. Integers other than the first numeric schema version are decimal strings. Ed25519 manifest signatures cover the exact raw UTF-8 manifest; the offline root signs the exact delegation bytes. Key ID is base64url(SHA-256(SPKI DER)).

App manifest, 17 fields:

```text
[1,"a7mc-update-manifest/2",release_id,"stable","windows","x86_64",
 semver,version_label,app_build_id,core_build_id,source_sha,
 runtime_auth_release_id,runtime_auth_build_id,min_bootstrap_semver,
 "free",created_at_s,[app_exe_artifact,app_core_artifact]]
```

Bootstrapper manifest, 14 fields:

```text
[1,"a7mc-bootstrapper-manifest/1",release_id,"stable","windows","x86_64",
 semver,version_label,bootstrapper_build_id,source_sha,min_bootstrap_semver,
 "free",created_at_s,bootstrapper_artifact]
```

Artifact tuple: `[artifact_id,kind,size_dec,sha256_b64url,""]`. App artifact ordering is fixed: EXE then core.

Delegation, 14 fields:

```text
[1,"a7mc-update-delegation/1",leaf_kid,leaf_spki_b64url,
 "bimoraa/a7omic-external",".github/workflows/a7mc_update_release.yml",
 "refs/heads/main","stable",purpose,min_sequence,max_sequence,
 issued_at_s,not_before_s,expires_at_s]
```

Delegation purpose is `update_manifest` or `bootstrapper_manifest`; one cannot authorize the other. Sequence bounds are inclusive and positive. Require `issued <= not_before < expires`, lifetime from issued at most 90 days, current time in `[not_before, expires)`, and manifest creation time within the delegation window. Validate the backend output with the Rust verifier; the PowerShell check has a less strict expiry boundary, so it is not sufficient by itself.

## Desktop discovery and delivery

CI upload alone does not make an update installable. The bootstrapper calls these authenticated A7MC operations on `ext.luaegis.net`: `/api/v9/update/resolve`, `/ticket`, `/download`, and `/telemetry`. Each request is a device-signed session frame with sequence at least 2 and an `X-A7MC-Session` locator. Reuse the auth transaction rules for entitlement, device generation, release revocation, exact response retries, and prior lease hash; do not invent a second session secret.

Resolve body: `[2,"stable","windows","x86_64",bootstrapper_semver,app_state,bootstrapper_state,prior_lease_hash]`. Each state has six fields: `[running_deployment_or_empty,running_sequence,highest_sequence,running_release_or_empty,failed_deployment_or_empty,failed_release_or_empty]`. Preserve separate anti-rollback watermarks for app and bootstrapper.

Every control reply starts with `[1,discriminator,generation,auth_lease_raw,auth_lease_kid,auth_lease_signature,server_time_s,"30"]`. Resolve appends either `[poll_after_s]` with discriminator `current`, or these ten fields with discriminator `app_update` / `bootstrapper_update`: `[update_lease_raw,online_kid,update_lease_signature,manifest_raw,leaf_kid,delegation_raw,root_kid,root_signature,manifest_signature,poll_after_s]`. Poll interval is positive and at most 3600 seconds.

Update lease body has 18 fields: `[1,"a7mc-update-lease/2",lease_id,session_id,device_id,generation,deployment_id,deployment_sequence,release_id,manifest_hash,fallback_deployment_or_empty,fallback_sequence_or_empty,fallback_release_or_empty,fallback_manifest_hash_or_empty,issued,not_before,expires,max_tickets]`. Lifetime is at most 120 seconds. Ticket caps are 8 for app, 4 for bootstrapper. Sign the typed length-prefixed `A7MC-UPDATE-LEASE-V2` transcript from `crates/a7mc_client/src/release.rs`; a signature over raw JSON is rejected.

Ticket request: `[1,update_lease_id,artifact_id,offset,prior_lease_hash]`. Response uses discriminator `ok` and appends `[ticket32_b64url,expires_at_s]` to the eight-field control prefix. Ticket lifetime is at most 60 seconds. Persist purpose, session, device generation, deployment, artifact, offset, count, and expiry under locks; reject another artifact or reused ticket.

Download request: `[1,ticket32_b64url,artifact_id,offset]`. It returns binary bytes, with `200` at offset zero or `206` for a resume. Content-Length must equal signed size minus offset. Full downloads have no Content-Range; resumed downloads require exactly `bytes <offset>-<size-1>/<size>`. No redirects or public R2 URLs are accepted. Stream the verified final object through the authenticated endpoint.

Telemetry request: `[1,event_id,attempt_id,event_name,deployment_id,release_id,error_code_or_empty,bytes,duration_ms,prior_lease_hash]`. Reply is the eight-field `ok` prefix. Event IDs deduplicate delivery. Keep telemetry redacted; filenames, keys, tokens, and arbitrary exception text do not belong here.

The current bootstrapper sends `Accept: text/plain; charset=utf-8` for control and `Accept: application/octet-stream` for download. The runtime sends `Accept: text/plain`. Current backend middleware and Nginx only admit the latter and only auth routes. Add exact allowed control forms and a download-only binary form, plus all four routes and session-header rules. Do not broadly relax host, query, Origin, content type, authorization, or redirect checks.

## Provisioning and implementation split

Read-only checks on 2026-09-22 found no GitHub repository variables or environments and unprotected main. The VPS A7MC secret directory has the auth signing key and symmetric root KEK; no updater root, delegated leaf, or delegation certificate was found there. These checks do not establish what may exist in an external offline vault.

Provision an offline Ed25519 updater root and a separate online manifest leaf. Keep the root private key offline in encrypted custody. The VPS gets the leaf private key and separate root-signed app/bootstrapper delegation certificates; it gets only the root public keys. The existing auth signing key continues to sign short-lived update leases. `a7mc_root_kek` encrypts core secrets and cannot replace an updater signing root.

Client workflow public configuration must include `A7MC_UPDATE_ROOT_CURRENT_SPKI_B64` and optionally `A7MC_UPDATE_ROOT_NEXT_SPKI_B64`, both canonical unpadded base64url SPKI DER, plus the existing auth pins `A7MC_SERVER_SPKI_CURRENT_B64` and `A7MC_SERVER_SPKI_NEXT_B64` in the same encoding. Add `LUAEGIS_RELEASE_BROKER_URL=https://api.luaegis.net`, `LUAEGIS_RELEASE_OIDC_AUDIENCE`, `A7MC_R2_UPLOAD_HOST`, `A7MC_SCRIPT_ID`, `A7MC_MIN_BOOTSTRAP_VERSION`, and `A7MC_WINDOWS_PUBLISHER_POLICY=free`. Enable `A7MC_UPDATE_RELEASE_ENABLED=true` only after acceptance. No Authenticode credential is needed.

The current release EXE requires a managed bootstrapper launch (`bootstrap_health.rs`, `managed_required = !debug_assertions`). The bootstrapper always resolves a signed deployment before launching. On a clean machine, it needs a signed manifest and artifact delivery; a `current` response without an installed signed pointer fails. Manually reviewed auth/client registry rows are enough for isolated native auth acceptance, but do not make the existing customer bootstrapper release usable. CI publication automation can be a separate follow-up if a reviewed operator publish ceremony produces the same signed deployment records. The delivery endpoints and offline-root trust chain are still required for that route.

Track the remaining implementation and acceptance work in these areas:

1. Broker DAL and additive migration: reservations, request receipts, upload grants, immutable artifacts, deployment sequences and canary state. Coordinate registry activation with migration 148's auth/client release tables. Back up and verify a snapshot before applying a migration.
2. Broker controller and routes: OIDC helper, strict request validation, R2 staging/final verification, exact receipts, purpose-bound manifest signing. Suggested files: `controller/internal/a7mc_update.controller.ts`, `core/storage/a7mc_update.ts`, `core/crypto/a7mc_update_manifest.ts`, and the three thin `app/api/internal/a7mc/update/*/route.ts` wrappers.
3. Update delivery: signed resolve/ticket/telemetry transactions, one-use download tickets, binary streaming, middleware and Nginx integration. Keep this distinct from the parent auth controller work until its shared lease/receipt interfaces are fixed.
4. Provisioning and acceptance: protected branch/environment, offline root custody and leaf delegation, private R2 access, Node-to-Rust signed fixtures, owner-canary native Windows install and resume tests, then public promotion gates.

Do not report production readiness from OIDC unit tests, a successful CI upload, or an unsigned build alone.

## Server configuration

The broker stays disabled unless `A7MC_RELEASE_BROKER_ENABLED=1`. It also requires the existing external-auth switch and script allowlist. `A7MC_RELEASE_WORKFLOW_SHAS` contains explicitly reviewed publishing source SHAs; `LUAEGIS_RELEASE_OIDC_AUDIENCE` must match the workflow.

Server secret settings point to absolute, non-symlink files with no world permissions: `A7MC_RELEASE_GITHUB_TOKEN_FILE`, `A7MC_UPDATE_LEAF_FILE` (base64url PKCS8), `A7MC_UPDATE_R2_ACCESS_KEY_FILE`, and `A7MC_UPDATE_R2_SECRET_KEY_FILE`. R2 uses `A7MC_UPDATE_R2_ENDPOINT` and `A7MC_UPDATE_R2_BUCKET`; the bucket is private. Public roots use `A7MC_UPDATE_ROOT_CURRENT_SPKI_B64` and optional `A7MC_UPDATE_ROOT_NEXT_SPKI_B64`.

`A7MC_UPDATE_APP_DELEGATION_FILE` and `A7MC_UPDATE_BOOTSTRAPPER_DELEGATION_FILE` each contain exactly `{raw_b64url,root_kid,signature_b64url}`. Those files contain public certificates. The offline root private key must never be configured on the VPS. Missing or invalid configuration returns a sanitized503 and never activates a release. Back up and verify the target database before applying migration149.
