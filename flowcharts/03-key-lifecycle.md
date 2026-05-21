# 03 — License Key Lifecycle

Full journey of a license key — from generation in the dashboard / Discord bot, through first execution (claim), to ban or revoke.

## State machine

```mermaid
stateDiagram-v2
  [*] --> Unclaimed     : generate / import / mass_generate

  Unclaimed --> Claimed : first /api/v8/auth/init succeeds<br/>(MOVE row from unused_keys → users<br/>fingerprint = client HWID)
  Unclaimed --> [*]     : revoke (delete from unused_keys)<br/>or expired & not compensated

  Claimed --> Reset     : admin / Discord triggers HWID reset<br/>(fingerprint = NULL, last_reset = now)
  Reset --> Claimed     : next exec rebinds HWID<br/>(user_set_fingerprint(new_hwid))

  Claimed --> Banned    : revoke / ban<br/>(status='banned', ban_reason, ban_until)
  Banned --> Claimed    : unban<br/>(status='active' or 'no_hwid')

  Claimed --> [*]       : key_expire passes & not compensated<br/>(execution rejected with EXPIRED)
```

## DB transitions

```mermaid
flowchart LR
  G[mass_generate / import / single generate]
  U[(unused_keys)]
  Cl[/api/v8/auth/init<br/>resolve_key]
  US[(users)]
  R[/api/v3/keys/revoke /<br/>dashboard ban]
  H[admin HWID reset]
  X[/admin compensate +days]

  G --> U
  U -- "first execute<br/>+ HWID claim" --> US
  U -- "delete (revoke)" --> Z((discarded))
  US -- "set status=banned" --> US
  R --> U
  R --> US
  H -- "fingerprint = NULL<br/>status = reset" --> US
  X -- "key_expire += days" --> U
  X -- "key_expire += days" --> US
```

## Where each transition lives

| Transition | Code path | DAL function |
|---|---|---|
| Generate (bulk, dashboard) | `controller/v3/projects/v3.users_manage.controller.ts → handle_mass_generate` | `unused_keys.unused_insert_batch` |
| Generate (single, bot) | `controller/v3/keys/v3.keys_generate.controller.ts → handle_keys_generate` | `unused_keys.unused_insert_batch([row])` |
| Import (file upload) | `users_manage.controller.ts → handle_users_import` | `unused_keys.unused_insert_batch` |
| Claim (first exec) | `core/auth/key_resolver.ts → resolve_key` | `users.user_claim_key` + `unused_keys.unused_delete` |
| Revoke unclaimed | `controller/v3/keys/v3.keys_revoke.controller.ts` | `unused_keys.unused_delete` |
| Revoke claimed (= ban) | same | `users.user_ban` |
| HWID reset | future admin action | `users.user_set_fingerprint(id, null)` |
| Compensate +days | `users_manage.controller.ts → handle_users_compensate` | `unused_keys.unused_extend_expiry_by_project` + `users.users_extend_expiry_by_project` |

## Why the unused_keys / users split

- **Smaller hot table for auth lookups.** `unused_keys` only contains rows that haven't been used; once claimed they're gone. The lookup table for active users (`users`) stays bounded by actual active users, not by every key ever issued.
- **Different schemas per phase.** Unclaimed keys need only `{key, project_id, script_id, key_note, key_expire}`. Claimed keys need full HWID/ban/exec/last-seen state — but only after they matter.
- **Explicit lifecycle.** A key is *either* unclaimed *or* claimed; never both. No status enum gymnastics.
