# Pending loader v9 fail-closed design

## Problem

The development route can serve a pending Luraph loader behind a short-lived operator token. The v9 auth controller currently treats the development allowlist as a telemetry switch: it returns `__dev_mode`, but it does not reject a pending-loader session that falls outside the allowlist. A valid token leak therefore exposes the pending artifact to any otherwise valid key while staging is active.

The current evidence path also cannot distinguish a successful staged request from a silent fallback to the live loader. The SDK always requests the live loader URL, while the development route uses a direct private-vararg snippet.

## Decision

Bind staging authorization to a server-issued stage ID, pending loader version, artifact SHA-256, and artifact size.

When development mode is enabled and `body.lv` equals `loader_dev_config.dev_version`, v9 treats the request as a staged-loader session. That session must carry a valid development token inside the encrypted init body. The token signature binds the stage ID, version, and digest. The verified token supplies the operator identity; the resolved script, key, and Roblox identity must then pass the existing AND-allowlist.

Any staged-version request with a missing, invalid, expired, or out-of-scope token is rejected before a session row is created. FFA is rejected for the staged version because it has no allowlisted key identity. A development token attached to a non-staged version is also rejected.

## Wire changes

`build_bootstrap()` adds the validated development token as a named bootstrap field only for the development bootstrap. The loader copies that value into `dt` in the v9 init body. The whole body already rides inside the existing AK1 and v9 envelope, so the token is not added to logs or response evidence.

The token remains in the development fetch URL because Roblox must fetch the private artifact before v9 auth. Its one-hour lifetime remains unchanged, while the signed payload moves to v2 and rejects every legacy or mismatched stage scope.

## Server enforcement

The auth controller loads the development config after it resolves the script and loader version.

- Active staged version plus no valid token: reject.
- Token present for any other version or while staging is disabled: reject.
- Active staged version plus FFA: reject.
- Active staged version plus a resolved key outside the script, key, or optional Roblox allowlist: reject.
- Active staged version plus verified token and allowlist match: create the session with sanitized development provenance in metadata and return `__dev_mode=true`.

The development route serves only a verified `pending` manifest row whose safety profile, version, size, and digest match the staged configuration. It never substitutes a newest, live, archived, or local plaintext artifact.

The provenance metadata contains only a server marker, numeric loader version, and artifact digest. It never stores the token or stage ID.

## Backward compatibility

The current live loader sends no `dt`. It remains valid because its `lv` does not equal the active pending version. When development mode is off, ordinary token-free sessions follow the existing path.

Promotion durably revokes development mode and waits for the bounded configuration cache to expire before publishing bytes. If revocation fails, promotion aborts. The promoted version therefore becomes an ordinary live version without requiring a development token.

## Telemetry

`/api/v9/tlog` accepts a session when either global testing mode is enabled or the persisted session metadata marks a verified staged-loader session. A random session ID still fails. Development telemetry is scoped by the same session authorization that passed v9 init.

## Trust boundary

`body.lv` remains client-reported telemetry. The stage capability proves that the request followed the authorized staged route and that the route served the reviewed digest; it is not remote attestation of arbitrary executor memory. A hostile client can modify its own loader bytes or report a different version. Acceptance evidence must therefore correlate the exact served digest, direct development URL, protected payload marker, and server-stamped session rather than claim cryptographic proof of executor byte identity.

## Verification

Contract tests cover token propagation, token omission from normal bootstraps, exact version matching, stale-token rejection, FFA rejection, every allowlist dimension, metadata provenance, and tlog admission.

Release evidence requires all of the following:

1. Loader safety and TypeScript checks pass.
2. The VPS builds a new pending Luraph artifact from the reviewed commit.
3. The served development artifact matches the workflow digest.
4. Potassium executes the direct private-vararg development snippet and reaches the protected payload marker.
5. The staged session carries sanitized development provenance.
6. The previous development configuration is restored after the test.

The live loader is not promoted by this work.
