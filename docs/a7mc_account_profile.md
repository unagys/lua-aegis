# A7MC signed account profile

This contract adds account metadata to the successful desktop auth-v3 start and refresh responses. The server obtains it from the license's scoped entitlement. Client environment variables, local settings, and request fields cannot supply the account identity or license expiry.

## Response versions

All indexes and array lengths below count JSON array elements. The body version is a JSON number at index `0`.

| Response | Body version | Exact length | Profile index |
| --- | --- | --- | --- |
| Runtime start | `3` | `17` | `16` |
| Bootstrapper start | `4` | `17` | `16` |
| Refresh for either purpose | `2` | `9` | `8` |

Each response keeps its existing fields in their existing positions, changes the body version, and appends the profile tuple. Init is unchanged. Legacy response bodies retain their old versions and lengths; no field is appended to them.

The outer 13-field frame, HMAC calculation, Ed25519 response transcript, lease-v2 transcript, and wrapping algorithms are unchanged. The profile is covered by the signed response body bytes. Clients must verify the complete response's proof, signature, and request/session bindings before accepting any profile field. Verifying the embedded lease alone does not authenticate the profile.

## Profile tuple

The profile is exactly seven elements:

```json
[1, "discord_id", "discord_username", "discord_display_name", "discord_avatar_url", "license_expires_at_s", "account_created_at_s"]
```

Index `0` is the JSON number `1`. Every other element is a JSON string. Objects, `null`, numeric timestamps, missing fields, extra fields, and unknown versions are invalid.

| Index | Field | Value |
| --- | --- | --- |
| `1` | Discord ID | Canonical 17–20 ASCII decimal digits, no leading zero, at most `18446744073709551615`; `""` when unlinked or unavailable |
| `2` | Discord username | Validated server metadata; `""` when unavailable |
| `3` | Discord display name | `""` until the server has this field; do not copy the username into it |
| `4` | Discord avatar URL | Validated direct Discord CDN URL; `""` when unavailable |
| `5` | License expiry | Positive canonical decimal Unix seconds; `""` means a verified lifetime license |
| `6` | Account creation | Positive canonical decimal Unix seconds for the licensed user row's `created_at`; `""` when unavailable |

Timestamp strings have no sign, whitespace, exponent, decimal point, or leading zero. Their numeric value is at most `9007199254740991`. The server converts a valid RFC3339 creation timestamp to whole Unix seconds. This is the licensed account's creation time, not the Discord account's creation time.

Only an explicit database `key_expire = null` produces the lifetime sentinel. Missing, malformed, non-positive, or unsafe expiry values fail closed. A missing or unverified profile means **unknown**, never lifetime. The UI must keep license expiry separate from the short lease expiry.

Both name fields allow at most 128 UTF-8 bytes. They reject Unicode general categories `Cc` and `Cs`, U+202A–U+202E, and U+2066–U+2069. Invalid optional metadata becomes an empty string on the server. Clients must enforce the same limits before exposing fields to the UI and render names as text.

When the Discord ID is empty, both names and the avatar are also empty. A first claim from `unused_keys` has no linked Discord profile or account creation timestamp in this response. In particular, `unused_keys.owner_id` and the key's creation time are not substitutes for account identity.

## Avatar URLs

An avatar URL is at most 2048 UTF-8 bytes and must be a canonical absolute HTTPS URL. Credentials, explicit ports, fragments, control characters, and URL normalization tricks are rejected. The host is exactly `cdn.discordapp.com` or `media.discordapp.net`.

Allowed paths are:

- `/avatars/<same-discord-id>/<hash>.<extension>`, where the hash is 32 lowercase hexadecimal characters with an optional `a_` prefix, and the extension is `png`, `webp`, `gif`, `jpg`, or `jpeg`.
- `/embed/avatars/<n>.png`, where `n` is `0` through `5`.

The URL may have one `size` query parameter with a value from `16`, `32`, `64`, `128`, `256`, `512`, `1024`, `2048`, or `4096`. Other parameters and duplicate parameters are rejected. The avatar path must belong to the tuple's Discord ID unless it is a default avatar.

The existing server cache may contain an `https://assets.luaegis.net/_s/image` proxy URL. The server unwraps only that exact host and path with one each of `url`, `w`, and `q`, validates the embedded CDN URL with the rules above, and emits the direct CDN URL. `w` must be one of the allowed sizes and `q` must be `75`. Proxy URLs are not emitted in the signed tuple.

## Refresh and UI state

Discord lookup is optional. The server reuses its existing resolver and waits at most 1.5 seconds for metadata, then keeps validated cached fields or empty optional fields. Discord failures do not change the known license expiry. New leases expire at `min(now + 90 seconds, license expiry)`; lifetime licenses still receive short leases.

Clients replace account metadata only after accepting the matching signed response. Clear it on account switch and sign-out, and do not expose a previous account's profile while the next account is authenticating. An empty optional name or avatar is unavailable metadata. It must not produce an invented identity, expiry date, or streak.

Backend normalization and lease limits are implemented in `lua-aegis/core/auth/a7mc_profile.ts`; regressions are in `lua-aegis/test/a7mc_profile.test.ts`. Protocol fixtures must use synthetic account data and cover the complete signed response, including the appended profile.
