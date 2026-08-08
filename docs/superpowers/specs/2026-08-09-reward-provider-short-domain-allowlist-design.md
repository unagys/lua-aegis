# Reward Provider Short-Domain Allowlist Design

## Problem

Checkpoint creation rejects valid provider-generated URLs when the provider uses an official short-link domain instead of its primary website domain. Shrtfly currently emits links on multiple domains, including `shrtslug.biz`, while ShrinkEarn emits links on `tpi.li`. The current central allowlist recognizes only `shrtfly.com` and `shrinkearn.com`.

## Decision

Keep the existing exact-host and subdomain validation model. Expand the central provider allowlist with every short-link domain currently listed on Shrtfly's official status page and the verified ShrinkEarn short-link domain.

The accepted Shrtfly roots are:

- `shrtfly.com`
- `stfly.biz`
- `stfly.vip`
- `shrtslug.biz`
- `stly.link`
- `stfly.cc`
- `shrtlk.click`
- `srtslug.biz`

The accepted ShrinkEarn roots are:

- `shrinkearn.com`
- `tpi.li`

## Security Boundary

The validation must continue comparing parsed hostnames, not raw URL strings. It may accept an exact allowed root or its subdomains. It must reject unrelated hosts and suffix lookalikes such as `shrtslug.biz.example.com`, `notshrtslug.biz`, and `tpi.li.example.com`.

No redirect following or remote request belongs in the save-time validation path. The allowlist remains static, reviewable, and fail-closed for trust-redirect providers.

## Implementation

Update `__provider_link_hosts` in `lua-aegis/lib/constants.ts`. Do not duplicate provider domains in the modal or controller because both already use the central `check_provider_link_host` path.

Add focused tests for:

- every accepted Shrtfly root;
- the ShrinkEarn `tpi.li` root;
- representative accepted subdomains;
- unrelated and suffix-lookalike domains;
- non-HTTP and malformed URLs remaining rejected.

## Verification

Run the focused reward-provider tests, the complete package type-check, and the production build. Review the resulting diff for security regressions and unrelated changes. The existing dirty loader files are outside this task and must remain untouched.
