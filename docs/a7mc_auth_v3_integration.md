# Desktop auth v3 integration

Status: the auth v3 controller, signed account profile, and migration 148 are implemented and tested locally for A7O-48. They are not deployed. The release broker and updater delivery remain integration work; their helper files alone do not enable a release.

## Verified mismatch

The published desktop source at `bimoraa/a7omic-external` commit `e62ea9c34cfc34c751b0c8efa8fcf55c297ea64d` requires auth body v3 for production builds. The inspected live backend accepts only body v1 init/start requests. This branch now dispatches body v3 separately and retains the legacy path. Removing Authenticode requirements does not resolve that mismatch.

V3 init has 17 fields; start has 12. Refresh requests retain their existing six-field body v1. Runtime and bootstrapper responses carry a 17-field lease v2 that binds the auth release, application release, and purpose. Bootstrapper start wraps only a session secret. It must never receive a core DEK.

The new fixture `lua-aegis/test/fixtures/a7mc_lease_v2.json` contains deterministic runtime and bootstrapper lease bytes, transcripts, signatures, and prior-lease hashes. Its public test seed is not a production credential. Cross-language verification must use the real Rust parser and verifier before this is treated as interoperability evidence.

## Server implementation

1. Add a trusted auth-release registry with purpose, script, build, binding hash, minimum client version, and lifecycle state. Runtime identities reference the existing encrypted-core release; bootstrapper identities have no core or DEK. Add a separate client-release registry that binds each application UUID/build to its authorized auth identity. Never create either record from public init/start input.
2. Extend session storage with the protocol body version, auth identity, client identity, purpose, and claimed TPM hardware hash. Keep existing v1 data and RPC behavior. A v3 bootstrapper session must be represented without inventing an encrypted-core row. Add explicit constraints for the legacy core reference and new auth reference.
3. Add v3 transactions using the existing DAL/RPC pattern. Each transition locks and rechecks the entitlement, script, auth release, client release, runtime core when applicable, device, and session. Init stores all identity fields; start must match them exactly. Refresh uses the stored identity and current registry state. A revoked release must not mint a new lease through a concurrent refresh.
4. Scope replacement sessions by purpose so starting the bootstrapper does not revoke a running application. Device reset still invalidates both purposes and their generation. Bind the claimed hardware hash after proof of the device key, within the same transaction. A hardware hash is not remote TPM attestation and must never change the `claimed` state to `attested`.
5. Preserve the existing byte-for-byte receipt retry behavior. Returning an old signed receipt must not extend its original expiry. Preserve entitlement, release, and device checks before cached responses are returned, and test races with reset/revocation.

Migration 148 requires predecessor 147 in the ledger. Before applying it, run the repository backup procedure and verify the snapshot manifest and reviewed source. A guarded deployment runner and deployed acceptance evidence are still required. No production database writes have been made.

## Approved release authorization design

The client updater expects a GitHub OIDC release broker at `https://api.luaegis.net/api/internal/a7mc/update/{reserve,upload,finalize}`. The user approved this integration on 2026-09-22. Its verifier and protocol helpers are being prepared; the complete broker and delivery are not yet enabled.

The proposed trust boundary is the existing client repository `bimoraa/a7omic-external`, its `main` release workflow `.github/workflows/a7mc_update_release.yml`, and the protected `a7mc-release` environment. The broker must verify GitHub's signature, issuer, configured audience, repository identity, workflow/ref, commit, run identity, token lifetime, and idempotency binding. Repository names alone are insufficient. Resolve exact IDs and environment configuration from GitHub before implementation.

Reserve may look up an already eligible runtime core. It cannot import a DEK or activate a core. Upload grants must be short-lived and bound to the reserved artifact, digest, length, and approved R2 destination. Finalize verifies stored bytes before signing manifests and exposing an owner-only canary. Unsigned Authenticode uses `publisher_policy="free"` and empty signer pins; Ed25519 manifest and protocol signatures remain mandatory.

The existing client core ceremony deliberately blocks new core publication and promotion until independent key-ingest and activation contracts exist. Keep those blocks. Initial integration can use the already active registered core; a new core ceremony requires a separately reviewed contract and receipt format.

## Acceptance gates

- Node-generated fixtures verified by the actual Rust v3 parser and signature verifier, including tampered purpose and release IDs.
- Isolated PostgreSQL tests for registry authorization, device binding, simultaneous activation, exact receipt recovery, revocation races, and legacy v1 compatibility.
- Reviewed migration, verified backup, deployment preflight, and rollback evidence.
- An intentionally unsigned Windows artifact authenticates against the deployed candidate using its real TPM identity: init, start, two refreshes, a dropped committed response, network expiry, and device/release revocation.

Until these gates pass, A7O-47 remains unreleased. Local helper tests and a green build do not establish production readiness.
