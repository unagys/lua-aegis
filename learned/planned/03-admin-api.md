# 03 — Admin API (`/api/v3/rewards/*`)

## Endpoint surface

All paths under `/api/v3/rewards/*`. JWT-cookie-authed; same middleware path as the existing rewards controller. Existing `GET /api/v3/rewards/[uuid]` is **extended**, not rewritten.

| Method | Path | Body / query | Purpose |
|---|---|---|---|
| GET | `/api/v3/rewards/[uuid]` | — | List rewards + analytics for the authed owner (existing endpoint; extended). |
| POST | `/api/v3/rewards/[uuid]` | `{ project_id, name }` | Create a new (inactive) reward attached to a project. |
| GET | `/api/v3/rewards/[uuid]/[reward_id]` | — | Full detail with checkpoints. |
| PUT | `/api/v3/rewards/[uuid]/[reward_id]` | `{ name?, link?, target_project?, settings? }` | Partial update. |
| DELETE | `/api/v3/rewards/[uuid]/[reward_id]` | — | Delete. |
| POST | `/api/v3/rewards/[uuid]/[reward_id]/activate` | — | Switch this reward to active (deactivates siblings in same project). |
| POST | `/api/v3/rewards/[uuid]/[reward_id]/checkpoints` | `{ name, url, provider, credential_id? }` | Append checkpoint at next `position`. |
| PUT | `/api/v3/rewards/[uuid]/[reward_id]/checkpoints/[cp_id]` | `{ name?, url?, provider?, credential_id?, position? }` | Update. |
| DELETE | `/api/v3/rewards/[uuid]/[reward_id]/checkpoints/[cp_id]` | — | Delete + renumber siblings. |
| POST | `/api/v3/rewards/[uuid]/[reward_id]/checkpoints/reorder` | `{ checkpoint_ids: string[] }` | Bulk reorder. |
| GET | `/api/v3/rewards/[uuid]/credentials` | — | List provider credentials. |
| POST | `/api/v3/rewards/[uuid]/credentials` | `{ provider, label, config }` | Create. |
| PUT | `/api/v3/rewards/[uuid]/credentials/[cred_id]` | `{ label?, config?, is_active? }` | Update. |
| DELETE | `/api/v3/rewards/[uuid]/credentials/[cred_id]` | — | Delete (refuse if any checkpoint references it). |
| GET | `/api/v3/rewards/[uuid]/[reward_id]/analytics?period=7d\|14d\|30d` | — | Reward-specific stats (today implemented at the aggregate level). |
| GET | `/api/v3/rewards/[uuid]/[reward_id]/blacklist` | — | List blacklist entries. |
| POST | `/api/v3/rewards/[uuid]/[reward_id]/blacklist` | `{ kind, value, reason?, expires_at? }` | Add entry. |
| DELETE | `/api/v3/rewards/[uuid]/[reward_id]/blacklist/[id]` | — | Remove. |

## Response envelope

Always `models.ok_response<T>(data)` / `models.err_response(msg, code)` per the existing convention. The list endpoint's `T` is `rewards_response` (already defined in [`models/idx/rewards.models.ts`](../../lua-aegis/models/idx/rewards.models.ts)) — don't change it.

## Activation atomicity (the only non-trivial endpoint)

```sql
-- POST /api/v3/rewards/[uuid]/[reward_id]/activate
BEGIN;
  UPDATE rewards SET active = false
    WHERE project_id = (SELECT project_id FROM rewards WHERE id = $reward_id);
  UPDATE rewards SET active = true WHERE id = $reward_id;
COMMIT;
```

The `UNIQUE INDEX rewards_one_active_per_project ... WHERE active = true` makes the wrong-order case a constraint violation, which is what we want — caller MUST wrap in a transaction.

## Settings conversion

The UI sends `reward_duration` and `cooldown` as **seconds**, but the input fields are in hours (the UI converts). The DB stores seconds (`reward_duration_s`, `cooldown_s`). No conversion needed on the controller boundary — just rename when reshaping for the response.

The DB also stores `max_hours_ceiling` (hours, integer) and `max_keys_per_day` directly — these come through as the UI's `max_hours` and `max_keys`.

## Auth pattern

Reuse the existing JWT-cookie auth from [`v3.rewards.controller.ts`](../../lua-aegis/controller/v3/rewards/v3.rewards.controller.ts):

```ts
const token = req.cookies.get('__atmc__sess__')?.value
if (!token) return err_response('Unauthorized', 'UNAUTHORIZED', 401)
const { payload } = await jose.jwtVerify(token, secret)
if (payload.sub !== params.uuid) return err_response('Forbidden', 'FORBIDDEN', 403)
```
