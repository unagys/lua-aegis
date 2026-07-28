# Cloudflare edge audit

`npm run audit:edge` probes the live Cloudflare edge and checks it against a written contract.
It needs no credentials, so it is safe from a laptop, from CI, or from the VPS.

```bash
cd lua-aegis
npm run audit:edge          # exits 1 if any check fails
```

Each run writes a timestamped JSON snapshot to `scripts/reports/evidence/`, so two runs can be
diffed to prove what a deploy or a Cloudflare rule change actually altered.

## Why this exists

Host routing lives in three places that can drift apart: Cloudflare DNS and rules, the
`middleware.ts` host guard, and `AUTH_NODES` in the VPS environment. Nothing failed loudly when
they disagreed — a buyer's request simply returned 404 and the storefront looked broken for that
customer only. This audit turns that silent drift into a failing exit code.

## How to read a failure

The checks assert intent, not just a status code, because a 404 can be correct or catastrophic
depending on the host.

| Kind | Meaning |
|---|---|
| `public_ok` | The URL must serve real content. Any 5xx is an outage. |
| `reach_app` | The request must clear the host guard and reach Next.js. The app may still answer 401 or 404 — that is fine, it proves routing works. |
| `host_blocked` | The path must **not** be served on this host. The host guard must reject it. |

Two signals separate an edge problem from an app problem:

- `cf-mitigated` present means Cloudflare blocked or challenged the request. It never reaches the
  app, so a payment webhook carrying that header is a lost delivery.
- A `404` whose body is the plain text `Not Found` is the `middleware.ts` host guard. The app's own
  404 uses the v3 JSON envelope instead. That one distinction is what tells a routing regression
  apart from an ordinary missing record.

## Adding a check

Append a row to `__checks` in [cf_edge_audit.ts](../scripts/cf_edge_audit.ts). Always fill in `why`
— it is printed next to any failure, so whoever is on call reads the intent rather than guessing
it from a URL.

Add a `reach_app` row whenever a new public path is allowlisted on the apex, and a matching
`host_blocked` row for a neighbouring path that must stay closed. The pair is what proves the
allowlist is narrow rather than merely present.

## Auditing Cloudflare configuration itself

The audit covers observable behaviour, which is what customers experience. Reading the stored
configuration (WAF custom rules, cache rules, zone settings, page rules) needs an API token with
**Zone → Zone: Read**, **Zone → DNS: Read**, **Zone → Zone WAF: Read**, and
**Zone → Config Rules: Read** on `luaegis.net`.

The token currently wired into the Cloudflare tooling can list rulesets but not read their rule
bodies, so rule contents cannot be verified from here yet. Behaviour-level checks in this audit
are unaffected.
