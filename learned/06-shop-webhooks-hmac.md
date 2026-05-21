# 06 — Shop webhooks + HMAC

## Purpose

Allow third-party shops (SellAuth, custom storefronts, Sellix, etc.) to **automatically generate keys** when a purchase completes. The shop POSTs an order event to JUNKIE's webhook URL; JUNKIE verifies HMAC, parses, evaluates custom conditions, calls `POST /keys` internally.

## HMAC scheme

| Aspect | Spec |
|---|---|
| Algorithms | SHA-1 (legacy) / **SHA-256 (recommended)** / SHA-512 (high security) |
| Header (typical) | `X-Signature: <hex>` — exact name configured per-webhook |
| Body canonicalization | Raw request body bytes (do NOT re-serialize JSON) |
| Secret | Per-webhook 32+ byte hex secret, configured when creating the webhook in the dashboard |
| Compare | Constant-time hex compare (e.g. `crypto.timingSafeEqual` in Node) |
| Replay window | (not documented by JUNKIE; standard practice is 5min from a `timestamp` header) |

### Verification pseudocode (Node-ish)

```ts
import { createHmac, timingSafeEqual } from 'node:crypto'

function verify_webhook(
  raw_body  : Buffer,
  signature_hex : string,
  secret    : string,
  algorithm : 'sha1' | 'sha256' | 'sha512' = 'sha256',
): boolean {

  const expected_hex = createHmac(algorithm, secret).update(raw_body).digest('hex')
  if (expected_hex.length !== signature_hex.length) return false
  return timingSafeEqual(Buffer.from(expected_hex), Buffer.from(signature_hex))

}
```

**For `lua-aegis`:** reuse the existing pattern from `csrf_fetch` + the existing `__atmc__` cookie + JWT envelope. Add a new `core/security/webhook_hmac.ts` with `verify_webhook_signature(raw_body, signature_hex, secret)`.

## Webhook event shape (illustrative — JUNKIE's docs are thin here)

```json
{
  "event"    : "order.completed",
  "timestamp": 1731234567,
  "order": {
    "id"          : "ord_abc",
    "total_amount": 9.99,
    "currency"    : "USD",
    "items"       : [{ "id": "premium_30d", "name": "Premium 30 Days", "quantity": 1 }]
  },
  "customer": {
    "email"     : "buyer@example.com",
    "discord_id": "1234567890"
  },
  "metadata": { "product_id": "lua_aegis_premium" }
}
```

## Custom Conditions DSL

JUNKIE's docs describe a **visual rule builder** with:

- **Field paths** in dot notation: `order.total_amount`, `customer.email`, `metadata.product_id`.
- **Condition types**: `Contains` / `Equals` / `Regex` / `Exists`.
- **Logic operators**: `AND` / `OR` / nested groups.

### Example

```
(payment.status equals "completed") AND
(item.quantity > 0) AND
(item.type equals "premium" OR item.type equals "standard")
```

Result: webhook fires the configured action (e.g. `POST /keys?provider_id=X&validity_minutes=43200&discord_id={customer.discord_id}`).

### Suggested JSON encoding for `lua-aegis`

Don't need a full Pratt parser. The visual DSL maps cleanly to:

```ts
type Rule =
  | { op: 'and' | 'or'; items: Rule[] }
  | { op: 'equals' | 'contains' | 'regex' | 'exists'; path: string; value?: string }
  | { op: 'gt' | 'lt' | 'gte' | 'lte'; path: string; value: number }
```

Tree-walker evaluator (~30 lines). Path resolution via `lodash.get(body, "a.b.c")` or hand-rolled `path.split('.').reduce((acc, k) => acc?.[k], body)`.

## Setup flow (from `/shop-webhooks/setup-and-config.md`)

1. Owner opens dashboard → "Webhooks" tab (admin only).
2. Click "Create webhook" → select store provider (SellAuth, Custom, etc.) → enter HMAC secret.
3. System generates the webhook URL.
4. Owner copies the URL into their store's webhook configuration.
5. Owner configures custom conditions + action (e.g. "generate a Premium 30-day key for this customer's discord_id").

## Security guidance (quoted)

> *"Never share your HMAC secret publicly or commit it to version control. Use environment variables or secure secret management systems."*
> — JUNKIE docs

## Idempotency

Store `external_id` (= shop's `order.id`) as a UNIQUE constraint in `reward_webhook_events`. Duplicate POSTs (shop retrying after timeout) hit the unique violation → no double-issuance.
