# Identifier Resolution Rules

Anywhere the v3 redesign accepts `{user_id|discord_id|script_key}` in a path or
query, the dashboard auto-detects the kind via
[core/security/resolve_user_identifier.ts](../../../../lua-aegis/core/security/resolve_user_identifier.ts).

## Detection rules (ordered)

| # | Regex                                                              | Kind         | DAL function                       |
|---|--------------------------------------------------------------------|--------------|------------------------------------|
| 1 | `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$` (case-insensitive) | `user_id`    | `users_dal.user_by_id`             |
| 2 | `^\d{17,20}$`                                                      | `discord_id` | `users_dal.user_by_discord(project_id, raw)` |
| 3 | `^[A-Za-z0-9]{32}$`                                                | `script_key` | `users_dal.user_by_key(project_id, raw)`     |

The resolver tries each shape in order. A miss in a more-specific branch falls
through to the next, so:

- A UUID-shaped value that doesn't match a `users.id` row will still attempt the
  Discord and key lookups (no false negative on shape collision).
- A 32-char alphanumeric value that happens to look like a UUID-stripped-of-hyphens
  will not be matched as `user_id` (regex requires the hyphens) — falls through
  to `script_key`.

## Why UUID first?

A 32-char alphanumeric value (no hyphens) could in theory collide with the
hex-fragment view of a UUID. Trying UUID *with hyphens* first means the only
genuine collision is at runtime DB level — a UUID-shaped string that happens to
be identical to some user_key character-for-character (impossible by design,
since user_keys are 32 mixed-case alphanumeric and UUIDs are 36-with-hyphens
lowercase hex). The branches are non-overlapping in practice.

## Discord snowflake bounds

Discord IDs are unsigned 64-bit integers serialized as decimal. As of 2026 they
range roughly `10^17` to `10^19`. The regex `^\d{17,20}$` covers the published
range plus headroom for a few more years of expansion. If we ever need to
support legacy 6–16 digit IDs (pre-2015 accounts), update the regex.

## Cross-project safety

`user_id` is globally unique (UUID), but every match is filtered to
`user.project_id === project_id` after the lookup so an attacker can't probe
across tenants by spraying UUIDs.

`discord_id` and `script_key` are project-scoped at the DAL level — `user_by_discord(project_id, raw)` and `user_by_key(project_id, raw)` both filter
by `project_id` directly.

## Caller patterns

### Path

```
GET  /api/v3/projects/{project_uuid}/users/{user_id|discord_id|script_key}
POST /api/v3/projects/{project_uuid}/users/{user_id|discord_id|script_key}/shutdown
POST /api/v3/projects/{project_uuid}/users/{user_id|discord_id|script_key}/message
```

The route segment is named `[user_id]` for backward compatibility with the
admin cookie-auth routes that share this directory. The controller treats the
value as `raw_identifier` regardless of segment name.

### Query string (legacy alias)

```
GET /api/v3/projects/{project_uuid}/users/get_sessions?discord_id=…
GET /api/v3/projects/{project_uuid}/users/get_sessions?identifier=…
```

Either query param works; the resolver doesn't care which.

## Error response

If no shape matches and no branch finds a row, the response is:

```jsonc
{
  "success"   : false,
  "__error"   : "No user matches this identifier in this project",
  "______code": "NOT_FOUND",
  "_________requestid__": "..."
}
```

Status: `404`. Never 403 — that would leak project membership for guesses
that happen to belong to *some* project but not this one.

## Examples

| Input                                          | Detected as   | Why |
|------------------------------------------------|---------------|-----|
| `f8a3c2d1-7e4b-4d8f-91c2-3a4b5c6d7e8f`         | `user_id`     | UUID with hyphens, hex |
| `867592202708582401`                           | `discord_id`  | 18 digits, all numeric |
| `aBcD1234EfGh5678IjKl9012MnOp3456`             | `script_key`  | 32 alphanumeric, no hyphens |
| `f8a3c2d17e4b4d8f91c23a4b5c6d7e8f`             | `script_key`  | 32 hex alphanumeric, no hyphens — UUID regex requires hyphens |
| `not-a-real-id`                                | `null`        | none of the regexes match |
