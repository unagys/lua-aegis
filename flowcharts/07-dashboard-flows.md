# 07 — Dashboard Flows

All authenticated dashboard mutations: project + script CRUD, mass-key tooling, and live stat reads.

## Common gate

Every project-scoped dashboard endpoint runs through the same gate:

```mermaid
flowchart LR
  Req[Browser request<br/>cookie: __atmc__sess__] --> RL{rate limit<br/>__rl_api_public}
  RL -- 429 --> X1[reject]
  RL -- ok --> JWT{verify JWT<br/>jose.jwtVerify}
  JWT -- 401 --> X2[Unauthorized]
  JWT -- ok: owner_id --> Own{project_by_id<br/>(uuid, owner_id)}
  Own -- 404 --> X3[Project not found]
  Own -- ok --> Handler[real handler]
```

Implemented as `__gate(req, project_uuid, bucket)` in `controller/v3/projects/v3.users_manage.controller.ts` and similar helpers in script controllers.

## Project + script CRUD

```mermaid
flowchart TB
  subgraph Project
    PG[GET    /api/v3/projects/users         → list with users]
    PR[POST   /api/v3/projects               → create]
    PP[PATCH  /api/v3/projects/:uuid         → rename / update settings]
    PD[DELETE /api/v3/projects/:uuid         → cascade delete]
  end

  subgraph Script
    SG[GET    /api/v3/projects/:uuid/scripts                          → list]
    SR[POST   /api/v3/projects/:uuid/scripts                          → create + upload .lua]
    SP[PATCH  /api/v3/projects/:uuid/scripts/:script_uuid             → update settings / file]
    SD[DELETE /api/v3/projects/:uuid/scripts/:script_uuid             → cascade]
    SS[GET    /api/v3/projects/:uuid/scripts/:script_uuid/stats       → active sessions + total execs]
    SL[GET    /api/v3/projects/:uuid/scripts/:script_uuid/loader      → download obfuscated loader.lua]
  end
```

Project DELETE cascade order (`projects.ts → project_delete`):
```
activity → unused_keys → sessions → analytics → users → scripts → projects
```

## Manage Users — mass tools

```mermaid
sequenceDiagram
  participant UI as Dashboard "Manage" modal
  participant API as v3.users_manage.controller
  participant DB as Supabase

  UI->>API: POST /users/keys/mass_generate { amount, days?, note? }
  API->>API: validate, gate (rate-limit + jwt + ownership)
  API->>API: generate N×32-char keys (gen_key)
  API->>DB: unused_keys.unused_insert_batch([row × N])
  API-->>UI: 201 { generated, keys[] }

  UI->>API: GET /users/keys/export?format=txt|json
  API->>DB: unused_keys.unused_by_project + users.users_by_project
  API-->>UI: file body with UNUSED KEYS section then USED KEYS section

  UI->>API: POST /users/import (multipart .txt | .json)
  API->>API: parse entries (label, days?, key?)
  API->>DB: unused_keys.unused_insert_batch
  API-->>UI: 201 { imported }

  UI->>API: POST /users/compensate { days }
  API->>DB: unused_keys.unused_extend_expiry_by_project
  API->>DB: users.users_extend_expiry_by_project
  API-->>UI: 200 { updated_unused, updated_users, total }
```

## Frontend wiring (mass-tools modal)

`app/(dashboard)/users/page.tsx`:

| UI control | API call | Validation |
|---|---|---|
| **Generate** button | `csrf_fetch('/api/v3/projects/:uuid/users/keys/mass_generate', POST)` | `amount` required; `days` optional (blank = permanent); `note` optional |
| **Download TXT/JSON** | `csrf_fetch('/api/v3/projects/:uuid/users/keys/export?format=...')` | none |
| **Upload + Confirm** | `csrf_fetch('/api/v3/projects/:uuid/users/import', POST, FormData)` | file required (max 5 MB), .txt or .json |
| **Add Days** | `csrf_fetch('/api/v3/projects/:uuid/users/compensate', POST)` | `days ≥ 1` |
| **Reset All HWIDs** | `csrf_fetch('/api/v3/projects/:uuid/users/reset-hwid', POST)` | none (hits separate route — out of scope here) |

## Live stat reads (no dashboard mutations)

| Stat | Endpoint | Source |
|---|---|---|
| Active Sessions per script | `GET /api/v3/projects/:uuid/scripts/:script_uuid/stats` | `sessions` count (live, no denorm) |
| Total Executions per script | same | `activity` count (live, no denorm) |
| Total Users per project | `GET /api/v3/projects/users` | `users` count |
| Execution Chart (24h/7d/30d) | `GET /api/v3/projects/:uuid/analytics` | `analytics` rollup table |
