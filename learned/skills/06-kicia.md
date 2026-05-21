---
provider           : Kicia.net
integration_model  : not-a-provider
verify_method      : n/a
needs_callback_url : n/a
docs_login_required: n/a
last_verified      : 2026-05-13
---

# Kicia.net

## Summary

Minimal public information available, but enough to be confident in one strong finding: **Kicia.net is almost certainly not an ad-locker / URL-shortener provider at all.** It is a Roblox script-hub brand (storefront + Discord community at `discord.gg/kicia`, project name "Kiciahook" / "KiciaHook V2/V3", popular for *Rivals* and *Dead Rails* scripts). Its `Get Key` flow itself uses **Linkvertise** and **Lootlabs** as the upstream ad-lockers, proxied through **Luarmor**'s `ads.luarmor.net/kicia-linkvertise` and `ads.luarmor.net/kicia-lootlabs` redirect endpoints. There is no evidence Kicia.net exposes a publisher-side verification API, postback URL, callback-hash format, or "earn money" signup of its own. The name "kicia" is colloquial Polish/Slavic for "kitty/cat," but the project's actual origin language is unclear from public sources (the Discord and GitHub artifacts are English-only). **Including `Kicia.net` in our `PROVIDER_ADAPTERS` registry alongside Linkvertise / Work.ink / Lootlabs was almost certainly a category error** — it belongs in a different table (a *consumer* of providers, not a *provider*). **Recommendation: remove Kicia.net from the provider list entirely.**

## Integration model

**`not-a-provider` — there is no integration to build.**

What we can determine from public sources:

- Kicia.net is a script-hub consumer site, not a publisher-side ad network. Its products are Roblox exploit scripts; its monetization is upstream ad-lockers (Linkvertise + Lootlabs) plumbed through Luarmor.
- No public developer / API / postback / callback documentation exists at `kicia.net/docs`, `kicia.net/developers`, `kicia.net/api`, or any third-party reference.
- The homepage (`kicia.net`) is hosted behind Cloudflare and returns 403 to non-browser fetches; the `/catalog` route is described by external indexers as a Roblox-script catalog with "Get Key" buttons, not a publisher dashboard.
- No GitHub repo, Reddit thread, archive.org snapshot, or forum post surfaces a Kicia-branded verify endpoint, hash format, or API key.

What we cannot determine without an account / direct site access:
- Whether Kicia.net offers any creator-side enrollment (we found no evidence it does).
- Whether `kicia.net` and the `Kiciahook` script hub are operated by the same team (search results suggest yes — both share the `discord.gg/kicia` invite).
- Country of origin (name is Slavic; community-facing content is English-only — could be Polish, Czech, or just a stylized handle).

If, against expectation, Kicia.net *does* run its own ad-locker (unverified), the most plausible default would be the AdLinkFly-clone shape: `GET /api?api=<key>&url=<dest>` returning a JSON `{ shortenedUrl }` and no hash-verify endpoint. That is a guess — do not implement on this basis without confirmation.

## Auth model

Unknown. No publisher dashboard or API-key issuance flow has been documented publicly. If a future API exists, the industry default for AdLinkFly-style shorteners is a single per-account `api_key` passed as a query string; the industry default for postback-style is a shared `secret` plus an HMAC. We have no signal pointing to either.

## API contract

None known. No request shape, response shape, hash format, hash lifetime, or rate limit is documented anywhere reachable from public search or web fetch.

The only Kicia-adjacent URLs we can confirm exist:

- `https://kicia.net/` — Cloudflare-fronted homepage (returns 403 to programmatic fetch).
- `https://kicia.net/catalog` — script catalog page (per third-party indexers).
- `https://ads.luarmor.net/kicia-linkvertise` — **Luarmor**-side redirect, not Kicia-side.
- `https://ads.luarmor.net/kicia-lootlabs` — **Luarmor**-side redirect, not Kicia-side.
- `https://discord.gg/kicia` — community Discord.

The last two endpoints belong to **Luarmor's `ads.luarmor.net` ad system** (already documented at `docs.luarmor.net/ad-system-rewards`); the `/kicia-*` is just a custom-URL slug Luarmor lets script authors choose. Kicia.net itself does not appear to expose any HTTP API.

## Dashboard UI notes

Could not load `kicia.net` directly (Cloudflare 403 on programmatic GET, WebFetch timeouts on the live URL). Per third-party search snippets, `/catalog` lists Roblox scripts (Rivals, Dead Rails, etc.) gated by a key system that pushes users out to Linkvertise or Lootlabs to earn the key. There is no visible "publisher signup," "developer," "API," or "earnings" section in any indexed page or archive snapshot we could enumerate.

## Our adapter — current state

Path: [lua-aegis/core/integrations/rewards/providers/kicia.ts](../../lua-aegis/core/integrations/rewards/providers/kicia.ts)

Stub. Returns `false` from `verify_completion`, so no checkpoint configured with Kicia.net will ever issue a key. This is the safe default and should remain in place.

Note the planned doc `10-provider-deep-dive.md` previously characterized Kicia.net as "Russian/CIS-focused" — this characterization is **not supported** by the public evidence gathered here. The visible artifacts (Discord, script catalog, YouTube tutorials, GitHub references) are English-language, and the name is Polish/Slavic for "kitty" rather than specifically Russian. That doc should be updated when this dossier is reviewed.

## Suggested adapter shape (pseudocode)

**Strongly recommend: remove Kicia.net from the registry.** Do not implement until at least one of the following is true:

1. An owner who actually has a Kicia.net publisher account confirms a publisher-side API exists and shares the request/response shape.
2. Public developer docs surface at `kicia.net/docs`, `kicia.net/developers`, `kicia.net/api`, or are linked from a known third-party comparison site.
3. We see archive.org snapshots of a publisher dashboard.

If forced to ship something against our better judgment, the safest no-op shape (because we have no verify endpoint to call) is to keep the current stub but explicitly mark the checkpoint as `unsupported` in the admin UI:

```ts
export const kicia: provider_adapter = {
  id: 'kicia',
  build_redirect_url(cp) { return cp.url },
  async verify_completion() {
    // - no public verify endpoint exists for kicia.net. fail closed. - \\
    return false
  },
}
```

**Do NOT** default to an AdLinkFly-style `GET /api?api=<key>&url=<dest>` call — there is zero evidence that endpoint exists on Kicia.net, and a 404/connect-refused on every checkpoint would noisily fail in production.

## Anti-bypass / known bypasses

No public bypass tooling specifically targets Kicia.net — because there is nothing Kicia-specific to target. The actual ad-locker steps in the Kicia user flow are Linkvertise and Lootlabs, both of which already have a deep ecosystem of bypass sites (`bypass.tools`, `keybypass.net`, `bypass.city`, `link-bypass.com`). YouTube/TikTok results for `"kicia key bypass"` are downstream consumers of those Linkvertise/Lootlabs bypass tools, not a Kicia-specific exploit.

If we ever did integrate a Kicia API (and again, we should not without confirmation it exists), the threat model is the same as any other obscure AdLinkFly clone: low publicly available bypass tooling because the audience is too small to motivate dedicated bypass work, but trivially bypassable with a generic AdLinkFly bypass.

## Sources

Few — this provider has near-zero technical public surface.

- [Kicia — Premium Roblox Scripts (catalog page)](https://kicia.net/catalog) — site itself returns 403 to programmatic fetches.
- [Kiciahook V3 — Grokipedia](https://grokipedia.com/page/Kiciahook_V3) — describes the Roblox script hub and its key-from-Linkvertise/Lootlabs flow.
- [RIVALS | KiciaHook V2 — Rscripts.net](https://rscripts.net/script/kiciahook-v2-kLbc) — third-party script index entry.
- [Kiciahook Hub — getexploits.com](https://getexploits.com/script/Kiciahook-Hub-o9n-480) — third-party hub entry.
- [Luarmor Ad System (Rewards) docs](https://docs.luarmor.net/ad-system-rewards) — confirms `ads.luarmor.net/<slug>` is Luarmor's custom-URL feature, not a Kicia API.

No publisher dashboard, no developer docs, no archive.org snapshot of a creator-side flow, no GitHub repo for an API client, no Reddit / SO / HN reference, no Trustpilot listing, no support email.

## Open questions

1. **Does Kicia.net offer a publisher / creator program at all, or is it purely a script-hub storefront?**
2. **Are `kicia.net` and `Kiciahook` (the script hub) operated by the same team?** Public artifacts (shared Discord, naming) suggest yes but it's not confirmed.
3. **Country of operation** — name is Slavic (Polish "kicia" = kitty) but community language is English. Polish? Czech? Stylized handle with no national origin?
4. **Why is `Kicia.net` in our `PROVIDER_ADAPTERS` registry at all?** Was this added on the assumption "obscure shortener," or did someone see Kicia gating Linkvertise/Lootlabs links and incorrectly categorize Kicia *itself* as the ad-locker? Recommend tracing the commit that added the stub and asking the original author.
5. **If a future Kicia publisher API does ship**, would it be AdLinkFly-clone or postback-style? No signal either way.
6. **Is Kicia.net's `/catalog` page itself just a Luarmor-script-store skin, or independently operated?** The exclusive use of `ads.luarmor.net/kicia-*` for key acquisition suggests deep Luarmor coupling.
7. **Should we *remove* Kicia.net from `PROVIDER_ADAPTERS` entirely** rather than ship a permanent stub? Listing it implies we'll support it; documented evidence says there's nothing to support.
