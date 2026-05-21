# 09 — HWID Reset & Ban / Unban

Two operational flows that mutate `users` rows after they've been claimed.

## HWID reset (admin-triggered, per-user or mass)

```mermaid
sequenceDiagram
  participant Admin as Dashboard / Discord cmd
  participant API as users_manage / single endpoint
  participant DAL as users.user_set_fingerprint
  participant DB as Supabase

  Admin->>API: reset HWID (single user) or "Reset All HWIDs" (mass)
  API->>API: gate (rate-limit + jwt + ownership)
  loop each affected user
    API->>DAL: user_set_fingerprint(user_id, null)
    DAL->>DB: UPDATE users<br/>SET fingerprint = NULL,<br/>    status = 'reset',<br/>    last_reset = epoch(now()),<br/>    total_resets = total_resets + 1
  end
  API-->>Admin: 200 { reset_count }

  Note over DB: next time user executes,<br/>auth_init.HWID-binding clause<br/>rebinds fingerprint = new HWID,<br/>status = 'active'
```

## State transitions

```mermaid
stateDiagram-v2
  active --> reset    : admin reset<br/>(fingerprint=NULL, last_reset=now, total_resets++)
  reset  --> active   : next exec<br/>(user_set_fingerprint(new_hwid))
  no_hwid --> active  : first exec<br/>(claim from unused_keys)
  active --> banned   : ban<br/>(status, ban_reason, ban_until, unban_token, banned_ip_hash)
  banned --> active   : unban (had fingerprint)<br/>(clear ban_*, status=active)
  banned --> no_hwid  : unban (fingerprint==NULL)<br/>(clear ban_*, status=no_hwid)
```

## Ban / unban

```mermaid
flowchart LR
  subgraph Ban
    B1[Discord /revoke OR<br/>Dashboard ban button] --> B2[users.user_ban]
    B2 --> B3[(UPDATE users SET<br/>status='banned',<br/>ban_reason, ban_until,<br/>unban_token, banned_ip_hash)]
  end

  subgraph Unban
    U1[Admin clear ban OR<br/>self-unban link] --> U2[users.user_unban]
    U2 --> U3[(read fingerprint;<br/>UPDATE status = active OR no_hwid;<br/>clear ban_*)]
  end
```

## Ban semantics

| Field | Meaning |
|---|---|
| `status='banned'` | gate at every auth lookup; `key_lookup_result.status='banned'` → 403 immediate reject |
| `ban_reason` | human-readable; surfaced in 403 error message to user |
| `ban_until` | unix seconds; `null` = permanent. when in the future, auth-init returns `Blacklisted for N days` |
| `unban_token` | random 32-char token. `null` when not banned. used by self-unban link sent via Discord |
| `banned_ip_hash` | last IP-hash that triggered the ban. used to detect ban evasion via VPN |

## Where the gate is enforced

The auth flow checks ban status in **two places**:

1. **`v8.auth_init.controller.ts`** (line ~190): blocks at session-creation time so banned keys never get past `/auth/init`.
2. **`v3.keys_validate.controller.ts`**: legacy / Discord-bot path; same gate via `resolve_key`.

Both paths derive `ban_reason / ban_until` from `users.ban_*` columns through `key_resolver.__from_user_row`.

## Self-unban (future)

The `unban_token` is set up but the self-unban endpoint isn't wired yet. Planned:

```
GET /api/v3/users/unban?token=<unban_token>
  → look up users WHERE unban_token = token
  → if found: user_unban(id), return 200 with redirect to dashboard
  → if not:   400
```

## What's NOT touched here

- HWID reset does NOT touch `unused_keys` (those rows have no HWID yet).
- Ban does NOT delete the `users` row — banned users are still visible in the dashboard for audit.
- Reset does NOT clear `total_executions` or `last_seen_at` — those are durable history.
