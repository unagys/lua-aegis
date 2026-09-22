# A7MC update broker contract

The release workflow reserves identities before building, uploads through short-lived R2 grants, and asks the backend to publish an owner canary. Runtime auth still resolves an existing eligible core. This broker must never import a DEK, register a core, or activate a core.

This document records the client contract at `e62ea9c34cfc34c751b0c8efa8fcf55c297ea64d`. The OIDC verifier, private broker endpoints, additive migration149, storage grants, immutable publication and delegated manifest signing are implemented. Authenticated update delivery and its middleware/Nginx routes are also implemented in migration150. Deployment provisioning and native canary acceptance remain unfinished. No production migration or release has run.

## Workflow authorization

Only `bimoraa/a7omic-external` (repository ID `1338450397`, owner ID `139134194`) may publish. The direct workflow is `.github/workflows/a7mc_update_release.yml` on `refs/heads/main`, in environment `a7mc-release`. Its event is `push`; release jobs run on GitHub-hosted runners. Reusable workflow claims are rejected until a separate explicit policy supports them. GitHub documents `job_workflow_ref` and `job_workflow_sha` as reusable-workflow-only claims. [OIDC claims](https://docs.github.com/en/actions/reference/security/oidc)

Construct `a7mc_create_release_oidc_verifier` once from server configuration:

- `audience`: exactly the workflow's `LUAEGIS_RELEASE_OIDC_AUDIENCE` variable.
- `allowed_workflow_shas`: reviewed full commit SHAs. Empty lists reject all releases. Do not replace this with a lookup that automatically trusts the current main commit.
- `github_read_token`: a dedicated server-side read credential restricted to `bimoraa/a7omic-external`, with Actions read and Contents read. Actions read covers the workflow-attempt and environment requests; Contents read covers the branch request. Metadata read is implicit. No administration or write access is needed. Never send this credential to a workflow or store it in a release row.

The returned verifier accepts the JWT and expected `{ source_sha, run_id, run_attempt }`, then returns the authenticated principal. The expected fields must match the release body or an existing reservation. It verifies RS256 with the fixed GitHub JWKS endpoint, issuer, audience, repository IDs and names, environment subject, branch, workflow, source SHA, run, and attempt. It requires `iat`, `nbf`, `exp`, and `jti`, with token age at most 300 seconds and lifetime at most 600 seconds. Both exact default subject formats are accepted because GitHub now supports immutable IDs in subjects; identity claims remain mandatory in both cases.

GitHub API provenance independently checks the exact run attempt and SHA, workflow path, same head repository, `push` event, and an active run. It also requires protected main and an environment deployment policy restricted to protected branches. Fetches use fixed GitHub URLs, no redirects, a five-second timeout, and bounded response bodies. Verification failures return a generic error without exposing JWTs or upstream details. [Workflow run API](https://docs.github.com/en/rest/actions/workflow-runs)

The permission requirements come from GitHub's [workflow attempt](https://docs.github.com/en/rest/actions/workflow-runs#get-a-workflow-run-attempt), [environment](https://docs.github.com/en/rest/deployments/environments#get-an-environment), and [branch](https://docs.github.com/en/rest/branches/branches#get-a-branch) endpoints. Create the credential through [GitHub fine-grained tokens](https://github.com/settings/personal-access-tokens), select only this repository, and save it directly to the protected secret file rather than chat or shell history.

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

The current bootstrapper sends `Accept: text/plain; charset=utf-8` for control and `Accept: application/octet-stream` for download. The runtime sends `Accept: text/plain`. Backend middleware and Nginx admit exactly these two control forms and the download-only binary form. All four routes require a canonical session locator and retain the host, query, Origin, cookie, content type, authorization and redirect gates. Delivery is disabled unless `A7MC_UPDATE_DELIVERY_ENABLED=1`.

## Provisioning and implementation split

On 2026-09-22, main branch protection was configured to prohibit force pushes and deletion, including administrators. The `a7mc-release` environment now admits protected branches only. Runtime workflow provenance additionally requires the exact reviewed source SHA allowlist; branch protection alone does not authorize a release. The VPS A7MC secret directory has the auth signing key and symmetric root KEK; no updater root, delegated leaf, or delegation certificate was found there. These checks do not establish what may exist in an external offline vault.

Provision an offline Ed25519 updater root and a separate online manifest leaf. Keep the root private key offline in encrypted custody. The VPS gets the leaf private key and separate root-signed app/bootstrapper delegation certificates; it gets only the root public keys. The existing auth signing key continues to sign short-lived update leases. `a7mc_root_kek` encrypts core secrets and cannot replace an updater signing root.

Client workflow public configuration must include `A7MC_UPDATE_ROOT_CURRENT_SPKI_B64` and optionally `A7MC_UPDATE_ROOT_NEXT_SPKI_B64`, both canonical unpadded base64url SPKI DER, plus the existing auth pins `A7MC_SERVER_SPKI_CURRENT_B64` and `A7MC_SERVER_SPKI_NEXT_B64` in the same encoding. Public repository variables now set the broker URL to `https://api.luaegis.net`, OIDC audience to `https://api.luaegis.net/a7mc-release`, script ID to `0940dc87-6c8d-45a8-870e-effa718ca93a`, minimum bootstrapper version to `1.0.0`, publisher policy to `free`, and release enabled to `false`. Set `A7MC_R2_UPLOAD_HOST` and the verified public key pins after key/storage provisioning. The VPS must use the same exact OIDC audience. Enable `A7MC_UPDATE_RELEASE_ENABLED=true` only after acceptance. No Authenticode credential is needed.

The current release EXE requires a managed bootstrapper launch (`bootstrap_health.rs`, `managed_required = !debug_assertions`). The bootstrapper always resolves a signed deployment before launching. On a clean machine, it needs a signed manifest and artifact delivery; a `current` response without an installed signed pointer fails. Manually reviewed auth/client registry rows are enough for isolated native auth acceptance, but do not make the existing customer bootstrapper release usable. CI publication automation can be a separate follow-up if a reviewed operator publish ceremony produces the same signed deployment records. The delivery endpoints and offline-root trust chain are still required for that route.

## Deploying the reviewed schema

The VPS uses local PostgreSQL database `lua_aegis` on `srv1690506`; it is not the hosted Supabase migration target. `lua-aegis/scripts/db_migrate_a7mc_vps_20260922.mjs` pins the exact migration147–150 source hashes, requires the existing reviewed147 ledger, verifies deployed function bodies/RLS/privileges, and refuses another host, database, OS user, database role or TCP connection. Its isolated PostgreSQL tests also reject changed public privileges.

Before applying schema changes, back up the database. The runner requires `/var/backups/lua-aegis/a7mc` owned by postgres with mode0700. It creates a new custom-format dump, checks its table-data inventory, records its SHA-256, and only then applies missing migrations in one locked transaction. Do not bypass a failed source, target or catalog guard. Run from the reviewed package directory as the local postgres account:

```bash
node scripts/db_migrate_a7mc_vps_20260922.mjs --source-check
node scripts/db_migrate_a7mc_vps_20260922.mjs --check
node scripts/db_migrate_a7mc_vps_20260922.mjs --apply --confirm-target srv1690506/lua_aegis
```

Keep both update flags disabled while provisioning. The runtime's existing Ed25519 auth keys are distinct from the new manifest leaf and offline updater root. Server files must be absolute paths, regular files rather than symlinks, and inaccessible to other users; root/service mode0640 is supported.

```text
A7MC_RELEASE_BROKER_ENABLED=0
A7MC_UPDATE_DELIVERY_ENABLED=0
A7MC_RELEASE_GITHUB_TOKEN_FILE=/etc/lua-aegis/secrets/a7mc_github_read
A7MC_UPDATE_LEAF_FILE=/etc/lua-aegis/secrets/a7mc_update_leaf.pk8.b64url
A7MC_UPDATE_APP_DELEGATION_FILE=/etc/lua-aegis/secrets/a7mc_app_delegation.json
A7MC_UPDATE_BOOTSTRAPPER_DELEGATION_FILE=/etc/lua-aegis/secrets/a7mc_bootstrapper_delegation.json
A7MC_UPDATE_R2_ACCESS_KEY_FILE=/etc/lua-aegis/secrets/a7mc_update_r2_access
A7MC_UPDATE_R2_SECRET_KEY_FILE=/etc/lua-aegis/secrets/a7mc_update_r2_secret
```

Also set the reviewed workflow SHA allowlist, OIDC audience, private R2 endpoint/bucket and root public pins described above. Each delegation file has exactly `raw_b64url`, `root_kid` and `signature_b64url`. Store the online leaf as canonical base64url PKCS8 DER. The offline root private key must never reach the VPS or GitHub workflow.

Use a dedicated private R2 bucket with public access disabled and credentials scoped to that bucket. Existing public asset storage is not a substitute. The backend needs write access to staging/final objects and read access to verify publication and stream downloads. Clients only receive short-lived staging PUT URLs; final downloads stay behind device auth.

The release broker hostname is `api.luaegis.net`, while this runtime listens on port3002. Include `deploy/nginx/a7mc-release-broker.location.conf.template` inside the API HTTPS server and define its documented rate-limit zone in the HTTP context. It forwards only the three broker paths to port3002 with fixed proxy identity. Keep the existing API routes on their current upstream. Install the updated `ext.luaegis.net.conf.template` for desktop delivery. Validate with `nginx -t` before reload. Real Nginx integration tests exercise both templates.

## Remaining release gates

1. Provision dedicated GitHub read access, private R2 storage, encrypted offline root custody and purpose-specific leaf delegations. Main protection and the protected-branch-only `a7mc-release` environment are configured. The user has not identified an existing GitHub release credential; do not copy a broad personal CLI token to the VPS.
2. Deploy the verified backend candidate and apply the reviewed schema through the backup guard. Register exact reviewed client/auth release identities; do not accept arbitrary client-supplied release IDs or create a new runtime core through the update broker.
3. Verify genuine Windows TPM init/start, two refreshes, lost-response retries, expiry, reset and revocation. Four signed profile fixtures passing Rust verification establish wire compatibility, not production login.
4. Publish an owner canary, test a clean unsigned install and resumed download against the private delivery endpoints, and confirm real Discord name/avatar/license expiry. Enable public delivery only after those checks pass. A development bypass or a green build is not canary acceptance.
