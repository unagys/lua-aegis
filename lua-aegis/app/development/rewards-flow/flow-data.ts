import type { Edge, Node }    from '@xyflow/react'
import { LANE, col, VSTACK } from './_layout'

// =============================================================================
// type definitions — each custom node type's data shape
// =============================================================================
export type VisitorNodeData         = { label: string; sub?: string }
export type BrowserNodeData         = { label: string; sub?: string }
// - api node now carries security contract metadata so the diagram reads as a security-architecture spec - \\
export type LuaAegisApiNodeData     = {
  label    : string
  endpoint : string
  method  ?: 'GET' | 'POST' | 'WS'
  security?: string  // - one-line auth / signing / nonce summary, e.g. "Bearer + CSRF" - \\
}
export type LuaAegisDbNodeData      = { label: string; op: 'INSERT' | 'UPDATE' | 'SELECT' }
export type ExternalServiceNodeData = { label: string; purpose: string }
// - ad-provider gains an optional contract field, used for provider anti-bypass APIs to show request/response shape - \\
export type AdProviderNodeData      = {
  label    : string
  tier    ?: string
  contract?: string  // - exact API contract, e.g. "POST hash= → { valid: bool }; TTL=10s; single-use" - \\
}
export type DecisionNodeData        = { label: string }
export type OutcomeNodeData         = { label: string; kind: 'success' | 'blocked' | 'abandoned'; reason?: string }
// - defense node: anti-userscript (client) or anti-bypass (server). technique uses ` — ` to separate trigger from fp-mitigation - \\
export type DefenseNodeData         = {
  label     : string
  side      : 'client' | 'server'
  technique : string                // - format: "<trigger condition> — <false-positive mitigation>" - \\
  mode     ?: 'hard' | 'soft'       // - hard = single-signal block; soft = contributes weighted score - \\
  weight   ?: number                // - for soft signals; aggregate threshold is 0.85 - \\
}

export type EdgeKind =
  | 'request'
  | 'response'
  | 'redirect'
  | 'db-write'
  | 'external'
  | 'external-resp'
  | 'branch-ok'
  | 'branch-fail'
  | 'terminal'

export type FlowEdgeData = { kind: EdgeKind }

// - typed nodes — preserves NodeProps<T> generic at the component side - \\
export type VisitorNode         = Node<VisitorNodeData,         'visitor'>
export type BrowserNode         = Node<BrowserNodeData,         'browser'>
export type LuaAegisApiNode     = Node<LuaAegisApiNodeData,     'lua-aegis-api'>
export type LuaAegisDbNode      = Node<LuaAegisDbNodeData,      'lua-aegis-db'>
export type ExternalServiceNode = Node<ExternalServiceNodeData, 'external-service'>
export type AdProviderNode      = Node<AdProviderNodeData,      'ad-provider'>
export type DecisionNode        = Node<DecisionNodeData,        'decision'>
export type OutcomeNode         = Node<OutcomeNodeData,         'outcome'>
export type DefenseNode         = Node<DefenseNodeData,         'defense'>

export type FlowNode =
  | VisitorNode
  | BrowserNode
  | LuaAegisApiNode
  | LuaAegisDbNode
  | ExternalServiceNode
  | AdProviderNode
  | DecisionNode
  | OutcomeNode
  | DefenseNode

// =============================================================================
// nodes — organized by phase A through H (visual columns)
// =============================================================================
export const FLOW_NODES: FlowNode[] = [

  // =======================================================================
  // Phase A — Discovery (cols 0–2)
  // visitor lands on /r/<slug>, browser tab renders the landing, bootstrap mounts SDKs
  // =======================================================================
  { id: 'visitor',           type: 'visitor',          position: { x: col(0), y: LANE.visitor },         data: { label: 'Visitor',                 sub: '' } },
  { id: 'browser',           type: 'browser',          position: { x: col(1), y: LANE.browser },         data: { label: 'Browser tab',             sub: '/r/<slug> page' } },
  // - landing page is client-rendered (use client). on mount, the entry-gate modal opens IF      - \\
  // - NEXT_PUBLIC_TURNSTILE_SITE_KEY is bundled — visitor MUST solve captcha before any /bootstrap - \\
  // - fetch fires. the modal mounts the Turnstile widget directly (sitekey is public per CF docs). - \\
  { id: 'api-bootstrap',     type: 'lua-aegis-api',    position: { x: col(2), y: LANE.api },             data: { label: 'Landing page',            endpoint: 'GET /r/<slug>',                            method: 'GET',  security: 'anonymous · entry-gate verify modal mounts Turnstile widget before any data fetch · skeleton loader during /bootstrap' } },
  // - the actual data fetch. siteverify-gated: requires X-Aegis-Turnstile header carrying the   - \\
  // - solved token. response is AES-256-GCM encrypted (reward_name + project_name + flags +     - \\
  // - sitekey) so unverified bypassers can't probe the policy. cli decrypts via lib/bootstrap_   - \\
  // - crypto.ts using the same hardcoded pepper. discord_user stays plaintext on the wire.       - \\
  { id: 'api-bootstrap-data', type: 'lua-aegis-api',   position: { x: col(2), y: LANE.api + 240 },       data: { label: 'Bootstrap data',           endpoint: 'GET /api/v3/r/<slug>/bootstrap',            method: 'GET',  security: 'Turnstile token in X-Aegis-Turnstile header (siteverify) · AES-256-GCM encrypted policy blob `s` + `st` salt · Discord identity plaintext' } },
  { id: 'ext-turnstile',     type: 'external-service', position: { x: col(2), y: LANE.ext },             data: { label: 'Cloudflare Turnstile',    purpose: 'CAPTCHA · siteverify hit from /bootstrap (not /start)' } },
  // - custom client-side fingerprint replaces FingerprintJS Pro. canvas + WebGL renderer +      - \\
  // - screen + timezone + languages → SHA-256 → 32-char hex visitor_id. incognito heuristic via  - \\
  // - navigator.storage.estimate(). zero-cost, no third-party SDK.                                - \\
  { id: 'ext-fingerprintjs', type: 'external-service', position: { x: col(2), y: LANE.ext + 130 },       data: { label: 'Client fingerprint',       purpose: 'canvas+WebGL+screen+tz → sha256 visitor_id · storage-quota incognito heuristic · pure browser API, no SDK' } },

  // =======================================================================
  // Phase B — Identity & Anti-userscript (cols 3–5)
  // 10 client-side probes feed a score-based decision aggregator.
  //
  // STATUS: aspirational / v1.2. server-side userscript_defense.ts ships 8 probes (sv-hmac,
  // sv-ip-binding, sv-vis-binding, sv-replay, sv-time-min, sv-header-consistency, sv-session-
  // window, sv-completion-idempotency) in shadow mode (REWARDS_USERSCRIPT_DEFENSE=shadow). the
  // 10 client probes below are the v1.2 expansion — needs bundled client SDK and tuned
  // false-positive thresholds, both deferred per /learned/todo/00-rewards-production-readiness P1.5.
  // =======================================================================
  // - HARD signals (any one fires → immediate block) - \\
  { id: 'cs-native-fn-integrity', type: 'defense', position: { x: col(3), y: LANE.cs +  0 * VSTACK.cs }, data: { label: 'Native fn integrity',       side: 'client', mode: 'hard',                technique: 'snapshot Function.prototype.toString.call(fetch / XHR.open / addEventListener) at boot; re-check at /start; both must include "[native code]" AND match length ±4 — runs once at submit time; legit devtools do NOT modify these' } },
  { id: 'cs-honeypot',            type: 'defense', position: { x: col(3), y: LANE.cs +  1 * VSTACK.cs }, data: { label: 'Honeypot endpoint',         side: 'client', mode: 'hard',                technique: 'client bundle contains literal string "/api/v3/r/<slug>/_bypass_skip_to_finish"; any visitor that hits it = bypass scanner — real client never references the path at runtime' } },
  { id: 'cs-handler-attribution', type: 'defense', position: { x: col(3), y: LANE.cs +  2 * VSTACK.cs }, data: { label: 'Click handler attribution', side: 'client', mode: 'hard',                technique: 'sha256(handler.toString() + nonce) signed into WeakMap at mount; recomputed at click_event and compared with crypto.timingSafeEqual — only fires when handler is swapped' } },
  { id: 'cs-prototype-tamper',    type: 'defense', position: { x: col(3), y: LANE.cs +  3 * VSTACK.cs }, data: { label: 'Prototype tamper guard',    side: 'client', mode: 'hard',                technique: 'snapshot Element.prototype.click.toString() + Document.prototype.querySelector.toString() + EventTarget.prototype.dispatchEvent.toString() at boot — < 0.1 % baseline FP from browser extensions' } },
  { id: 'cs-adblock',             type: 'defense', position: { x: col(3), y: LANE.cs +  4 * VSTACK.cs }, data: { label: 'AdBlock probe',             side: 'client', mode: 'hard',                technique: 'inject .adsbox bait div + dummy GET /ads.js; blocked = adblock active — ads must load for monetization to work; FP acceptable (UX surfaces "disable adblock" hint)' } },
  { id: 'cs-iframe',              type: 'defense', position: { x: col(3), y: LANE.cs +  5 * VSTACK.cs }, data: { label: 'Iframe / embed probe',      side: 'client', mode: 'hard',                technique: 'top !== window OR location.ancestorOrigins.length > 0 — framing is explicitly disallowed; legit embeds (Notion / Discord preview) are out of scope by design' } },

  // - SOFT signals (contribute to weighted score; aggregate threshold = 0.85) - \\
  { id: 'cs-webdriver',           type: 'defense', position: { x: col(3), y: LANE.cs +  6 * VSTACK.cs }, data: { label: 'WebDriver probe',           side: 'client', mode: 'soft', weight: 0.7, technique: 'navigator.webdriver === true OR /HeadlessChrome/.test(UA) OR window.chrome?.runtime?.onConnect defined — automated-browser fingerprint; rarely fires on real Chrome' } },
  { id: 'cs-timing-fingerprint',  type: 'defense', position: { x: col(3), y: LANE.cs +  7 * VSTACK.cs }, data: { label: 'Timing fingerprint',        side: 'client', mode: 'soft', weight: 0.6, technique: '[t_bootstrap, t_first_mousemove, t_first_click] — flag if (t_click − t_bootstrap) < 500 ms OR perfectly-regular intervals — autofill / mobile users get partial score (0.3) not full' } },
  { id: 'cs-canvas-fp',           type: 'defense', position: { x: col(3), y: LANE.cs +  8 * VSTACK.cs }, data: { label: 'Canvas fingerprint',        side: 'client', mode: 'soft', weight: 0.5, technique: 'render text "Cwm fjordbank glyphs vext quiz" at 96×32 px; sha256(canvas.toDataURL()); cross-reference against known browser baselines — headless / spoofed canvas diverges' } },
  { id: 'cs-tampermonkey',        type: 'defense', position: { x: col(3), y: LANE.cs +  9 * VSTACK.cs }, data: { label: 'Userscript API surface',    side: 'client', mode: 'soft', weight: 0.4, technique: 'typeof unsafeWindow !== "undefined" OR any(key in window for key in GM_API_NAMES) — legit users often have Tampermonkey for unrelated scripts; meaningful only combined with another signal' } },

  // - decision aggregator + cloudflare edge in the same column - \\
  { id: 'd-client-defense', type: 'decision',         position: { x: col(5), y: LANE.decision },        data: { label: 'Anti-userscript: hard signal OR soft score ≥ 0.85?' } },
  { id: 'ext-cloudflare',   type: 'external-service', position: { x: col(5), y: LANE.ext },             data: { label: 'Cloudflare Edge',         purpose: 'TLS · JA3/JA4 fingerprint · Bot Mgmt' } },

  // =======================================================================
  // Phase C — Gate / Pre-checks (cols 6–8)
  // /start runs blacklist + cooldown + daily-cap + custom VPN + incognito + Discord-OAuth gate
  // and stamps a click row. Turnstile siteverify has already run upstream at /bootstrap.
  // =======================================================================
  { id: 'api-start',         type: 'lua-aegis-api',    position: { x: col(6), y: LANE.api },             data: { label: 'Start flow',              endpoint: 'POST /api/v3/r/<slug>/start', method: 'POST', security: 'anonymous · body: { visitor_id, is_incognito } (no turnstile_token — gated at /bootstrap) · sets __aegis_rwd_ct_<slug> cookie (httpOnly, sameSite=lax, 30 min)' } },
  { id: 'ext-ipqs',          type: 'external-service', position: { x: col(6), y: LANE.ext },             data: { label: 'ip-api + ASN blocklist',  purpose: 'VPN / proxy / datacenter detection · ip-api.com (free, no key) + curated RFC 1918 + datacenter ASN blocklist · gated on r.block_vpn' } },

  { id: 'sv-blacklist',      type: 'defense',          position: { x: col(7), y: LANE.sv + 0 * VSTACK.sv }, data: { label: 'Blacklist lookup',        side: 'server', mode: 'hard', technique: 'SELECT 1 FROM reward_blacklist WHERE visitor_id=$1 OR ip_hash=$2 OR asn=$3 — hits on prior caught attempts; entries decay after 30 d unless severity=high' } },
  { id: 'sv-rate-limit',     type: 'defense',          position: { x: col(7), y: LANE.sv + 1 * VSTACK.sv }, data: { label: 'Rate limiter',            side: 'server', mode: 'hard', technique: 'leaky-bucket per (ip_hash, slug): 5 req / 10 s window; Redis INCR + EXPIRE — prevents /start brute-force retry' } },
  { id: 'sv-asn-reputation', type: 'defense',          position: { x: col(7), y: LANE.sv + 2 * VSTACK.sv }, data: { label: 'ASN reputation',          side: 'server', mode: 'soft', weight: 0.6, technique: 'lookup ASN via IPQS; check against BYPASS_AS_A_SERVICE_ASNS (DO, AWS Lambda, GCP run, CF workers) — soft because legit users may use VPS; combine with other signals' } },

  { id: 'd-pre-checks',      type: 'decision',         position: { x: col(8), y: LANE.decision },        data: { label: 'Pre-checks pass?' } },
  { id: 'db-clicks',         type: 'lua-aegis-db',     position: { x: col(8), y: LANE.db },              data: { label: 'reward_clicks',           op: 'INSERT' } },

  // =======================================================================
  // Phase D — Provider Redirect (cols 9–10)
  // /step issues 302 to chosen provider; visitor watches the ad
  // =======================================================================
  { id: 'api-step',          type: 'lua-aegis-api',    position: { x: col(9), y: LANE.api },             data: { label: 'Step redirect',           endpoint: 'GET /api/v3/r/<slug>/step/[idx]', method: 'GET', security: 'click_token via __aegis_rwd_ct_<slug> cookie (query fallback on first hop) · 302 to provider URL · Lootlabs gets &puid=<click_token>&data=<encrypted> appended' } },
  { id: 'prov-linkvertise',  type: 'ad-provider',      position: { x: col(10), y: LANE.provider + 0 },   data: { label: 'Linkvertise',             tier: 'anti-bypass token (TTL=10s)' } },
  { id: 'prov-workink',      type: 'ad-provider',      position: { x: col(10), y: LANE.provider + 130 }, data: { label: 'Work.ink',                tier: 'single-use UUID token' } },
  // - Lootlabs Basic Anti Bypass = Redirect API: at save time the controller POSTs to          - \\
  // - creators.lootlabs.gg/api/public/url_encryptor with our /ads/callback as destination_url + - \\
  // - the owner's api_token. CF returns a URL-encoded AES-256 token. cached in                   - \\
  // - provider_flags.lootlabs_data. visit time = step appends `&data=<token>` to the link →      - \\
  // - Lootlabs honours the encrypted destination instead of the dashboard's preset.              - \\
  { id: 'prov-lootlabs',     type: 'ad-provider',      position: { x: col(10), y: LANE.provider + 260 }, data: { label: 'Lootlabs',                tier: 'Redirect API (URL Encryptor) + Postback API' } },

  // =======================================================================
  // Phase E — Callback Verification (cols 11–15)
  // /callback runs 8 server-side anti-bypass checks, calls provider AB API, decides verify
  // =======================================================================
  { id: 'api-callback',      type: 'lua-aegis-api',    position: { x: col(11), y: LANE.api },            data: { label: 'Verify callback',         endpoint: 'GET /ads/callback/<start_token>/<finish_token>', method: 'GET', security: 'two opaque 32-hex tokens in path (~128 bits entropy each) · click_token via cookie · provider hash via ?hash=/?key=/?data=' } },
  // - Lootlabs (only) fires a server-to-server postback when each click completes. it carries  - \\
  // - the click_token we attached as &puid, plus ip + unique_id. arrives in parallel with the   - \\
  // - visitor's return-redirect; the api-callback adapter polls for the row to land.             - \\
  { id: 'api-postback',      type: 'lua-aegis-api',    position: { x: col(11), y: LANE.api + 240 },      data: { label: 'Lootlabs postback intake', endpoint: 'GET /ads/postback/<owner_token>',  method: 'GET', security: 'per-owner 32-hex secret in path (accounts.postback_token, lazy-minted) · accepts ?click_id=&ip=&unique_id= from Lootlabs S2S · returns 200 fast (no DB joins, no auth beyond path token)' } },
  { id: 'db-postbacks',      type: 'lua-aegis-db',     position: { x: col(11), y: LANE.db + 140 },       data: { label: 'reward_postbacks',         op: 'INSERT' } },
  { id: 'db-provider-status',type: 'lua-aegis-db',     position: { x: col(11), y: LANE.db },             data: { label: 'provider_health',         op: 'SELECT' } },
  { id: 'd-provider-failover', type: 'decision',       position: { x: col(11), y: LANE.decision },       data: { label: 'Primary provider 5xx? failover?' } },

  // - 8 server-side anti-bypass probes stacked at col 12 - \\
  { id: 'sv-hmac',                  type: 'defense', position: { x: col(12), y: LANE.sv + 0 * VSTACK.sv }, data: { label: 'HMAC signature',          side: 'server', mode: 'hard', technique: 'expected = HMAC-SHA256(click_token + step + hash, REWARDS_HMAC_SECRET); compare to ?sig= with crypto.timingSafeEqual — catches tampered callback URLs' } },
  { id: 'sv-ip-binding',            type: 'defense', position: { x: col(12), y: LANE.sv + 1 * VSTACK.sv }, data: { label: 'IP binding check',        side: 'server', mode: 'hard', technique: 'sha256(client_ip + IP_SALT).slice(0,16); compare to reward_clicks.ip_hash; allow IPv6 /64 prefix match for mobile NAT — catches proxy farms' } },
  { id: 'sv-vis-binding',           type: 'defense', position: { x: col(12), y: LANE.sv + 2 * VSTACK.sv }, data: { label: 'visitor_id binding',      side: 'server', mode: 'hard', technique: 'FingerprintJS visitor_id from /start cookie compared to /callback header — identity drift inside the same session is suspicious' } },
  { id: 'sv-replay',                type: 'defense', position: { x: col(12), y: LANE.sv + 3 * VSTACK.sv }, data: { label: 'Replay protection',       side: 'server', mode: 'hard', technique: 'nonce_store.consume(click_token + step + hash) via Redis SET NX EX 600; second attempt returns false — defeats hash re-submission' } },
  { id: 'sv-time-min',              type: 'defense', position: { x: col(12), y: LANE.sv + 4 * VSTACK.sv }, data: { label: 'Time-on-provider min',    side: 'server', mode: 'hard', technique: '(now − reward_clicks.step_emitted_at[idx]) >= 2000 ms; real ad watch ≥ 5 s — 2 s is generous lower bound, no legitimate FP' } },
  { id: 'sv-header-consistency',    type: 'defense', position: { x: col(12), y: LANE.sv + 5 * VSTACK.sv }, data: { label: 'Header consistency',      side: 'server', mode: 'hard', technique: 'sha256(req.headers.user_agent + sec_ch_ua_platform + accept_encoding); compare to reward_clicks.header_hash — mismatch = different HTTP client at /callback' } },
  { id: 'sv-session-window',        type: 'defense', position: { x: col(12), y: LANE.sv + 6 * VSTACK.sv }, data: { label: 'Session window bounds',   side: 'server', mode: 'hard', technique: '(now − reward_clicks.started_at) ∈ [4 s, 30 min]; below = speed-run, above = stale replay — 4 s lower bound is well below realistic human time' } },
  { id: 'sv-completion-idempotency',type: 'defense', position: { x: col(12), y: LANE.sv + 7 * VSTACK.sv }, data: { label: 'Completion idempotency',  side: 'server', mode: 'hard', technique: 'idempotency_key = sha256(click_token + step); SELECT id FROM reward_completions WHERE idempotency_key=$1; reject if present — prevents double-INSERT under retries' } },

  // - aggregator decision + receipt sidecar in col 13 / 14 - \\
  { id: 'd-server-defense',  type: 'decision',         position: { x: col(13), y: LANE.decision },       data: { label: 'Anti-bypass: all hard signals OK?' } },
  { id: 'sv-receipt-signed', type: 'defense',          position: { x: col(14), y: LANE.sv + 0 * VSTACK.sv }, data: { label: 'Signed receipt',          side: 'server', mode: 'hard', technique: 'issue receipt = { click_token, step, completed_at, sig=HMAC(secret, payload) }; persisted to reward_completions.receipt — informational audit chain, not a gate' } },

  // - provider antibypass API calls in col 14 - \\
  { id: 'pab-linkv',         type: 'ad-provider',      position: { x: col(14), y: LANE.prov_ab + 0   }, data: { label: 'Linkvertise verify',       tier: 'anti_bypassing', contract: 'POST publisher.linkvertise.com/api/v1/anti_bypassing { token, hash } → { valid: bool }; TTL=10s; single-use' } },
  { id: 'pab-workink',       type: 'ad-provider',      position: { x: col(14), y: LANE.prov_ab + 160 }, data: { label: 'Work.ink verify',          tier: 'isValid',        contract: 'GET work.ink/_api/v2/token/isValid/<uuid>?deleteToken=1 → { valid: bool, paid: bool }; consumes token on read' } },
  // - controller gate (handle_callback_opaque): for Lootlabs, run adapter ONLY when Advanced is - \\
  // - enabled (provider_flags.lootlabs_advanced). Basic-only mode trusts the encrypted-redirect  - \\
  // - landing as completion proof (visitor decryption proves Lootlabs honoured our token).        - \\
  // - so this node represents the Advanced path: poll reward_postbacks 8s; consume on match.       - \\
  { id: 'pab-lootlabs',      type: 'ad-provider',      position: { x: col(14), y: LANE.prov_ab + 320 }, data: { label: 'Lootlabs verify (advanced)', tier: 'Postback (S2S)',   contract: 'gated on provider_flags.lootlabs_advanced. SELECT * FROM reward_postbacks WHERE click_id=$puid AND provider=Lootlabs AND consumed_at IS NULL (8s poll, 10min TTL, ip_hash cross-check); UPDATE consumed_at on success. requires public URL (Lootlabs server can’t reach LAN IPs).' } },

  { id: 'd-verify-provider', type: 'decision',         position: { x: col(15), y: LANE.decision },       data: { label: 'Provider verify = TRUE?' } },

  // =======================================================================
  // Phase F — Completion (cols 16–17)
  // INSERT reward_completions OR reward_blacklist; decide more checkpoints
  // =======================================================================
  { id: 'db-completions',    type: 'lua-aegis-db',     position: { x: col(16), y: LANE.db },              data: { label: 'reward_completions',     op: 'INSERT' } },
  { id: 'db-blacklist',      type: 'lua-aegis-db',     position: { x: col(16), y: LANE.db + 140 },        data: { label: 'reward_blacklist',       op: 'INSERT' } },
  { id: 'd-more-cp',         type: 'decision',         position: { x: col(17), y: LANE.decision },        data: { label: 'More checkpoints?' } },

  // =======================================================================
  // Phase G — OAuth & Finish (cols 18–21)
  // Discord OAuth proper sequence (4 nodes) → /finish issues key
  // =======================================================================
  { id: 'd-discord',          type: 'decision',         position: { x: col(18), y: LANE.decision },       data: { label: 'require_dc_oauth2?' } },
  { id: 'api-oauth-redirect', type: 'lua-aegis-api',    position: { x: col(19), y: LANE.api },            data: { label: 'OAuth redirect',         endpoint: 'GET /api/v3/oauth/discord/redirect',  method: 'GET',  security: 'state nonce in cookie · CSRF protection on return' } },
  { id: 'ext-discord-oauth',  type: 'external-service', position: { x: col(20), y: LANE.ext },            data: { label: 'Discord OAuth server',   purpose: 'discord.com/api/oauth2/authorize → /token exchange' } },
  { id: 'api-oauth-callback', type: 'lua-aegis-api',    position: { x: col(20), y: LANE.api },            data: { label: 'OAuth callback',         endpoint: 'GET /api/v3/oauth/discord/callback',  method: 'GET',  security: 'state cookie match · exchange code → access_token' } },
  { id: 'sv-oauth-jwt-validate', type: 'defense',       position: { x: col(20), y: LANE.sv },             data: { label: 'JWT signature validate', side: 'server', mode: 'hard', technique: 'verify Discord ID-token JWT against discord public keys (JWKS); check exp / iss / aud; stamp reward_clicks.discord_user_id from sub claim' } },
  { id: 'db-discord-users',   type: 'lua-aegis-db',     position: { x: col(20), y: LANE.db },             data: { label: 'discord_users (cache)',  op: 'UPDATE' } },

  // - /finish stacks if r.allow_extend=true AND visitor has an active row for THIS reward       - \\
  // - (user_extend_expire bumps key_expire). otherwise mints fresh — partial unique index        - \\
  // - users_project_discord_reward_uniq on (project, discord, reward) allows multiple rewards    - \\
  // - per Discord user per project. Discord username + avatar enriched from __aegis_rwd_dc_user  - \\
  // - cookie (no extra API call). key_note stamped "Reward - <reward.id>" so bot-side flows         - \\
  // - can attribute the user back to the originating reward.                                       - \\
  { id: 'api-finish',         type: 'lua-aegis-api',    position: { x: col(21), y: LANE.api },            data: { label: 'Finish + issue',         endpoint: 'POST /api/v3/r/<slug>/finish',        method: 'POST', security: 'click_token validated · all checkpoints completed · idempotent · stacks via user_extend_expire when r.allow_extend · stamps key_note="Reward - <reward.id>" on fresh rows' } },

  // =======================================================================
  // Phase H — Issuance (cols 22–23)
  // INSERT users → success terminal. rewards flow ENDS here.
  // NOTE: what happens next (loader uses script_key → /scripts/v9/auth_init → HWID bind) is the
  //       whitelist / loader subsystem, NOT the rewards system. visualized separately, not here.
  // =======================================================================
  { id: 'db-users',           type: 'lua-aegis-db',     position: { x: col(22), y: LANE.db },             data: { label: 'users (key + note)',     op: 'INSERT' } },
  { id: 'out-success',        type: 'outcome',          position: { x: col(23), y: LANE.api },            data: { label: 'Key issued',             kind: 'success', reason: 'script_key + key_note="Reward - <reward.id>" written to users + rendered on /r/<slug>/done?ct=<click_token>. loader / HWID binding handled by the whitelist subsystem (separate diagram).' } },

  // =======================================================================
  // Failure outcome stacks — each grouped under the decision that emits them
  // =======================================================================
  // - client-defense failure outcomes (Phase B, col 5) — 12 outcomes - \\
  { id: 'out-fn-hook',          type: 'outcome', position: { x: col(5), y: LANE.out +  0 * VSTACK.out }, data: { label: 'Blocked: native_fn_hooked',     kind: 'blocked', reason: 'fetch / XHR / addEventListener .toString diverged from boot snapshot — runtime hook detected' } },
  { id: 'out-honeypot',         type: 'outcome', position: { x: col(5), y: LANE.out +  1 * VSTACK.out }, data: { label: 'Blocked: honeypot_hit',         kind: 'blocked', reason: 'visitor hit /_bypass_skip_to_finish — only referenced in JS strings, never called by real flow' } },
  { id: 'out-handler-tamper',   type: 'outcome', position: { x: col(5), y: LANE.out +  2 * VSTACK.out }, data: { label: 'Blocked: handler_replaced',     kind: 'blocked', reason: 'click handler signature at click time ≠ mount-time signature — handler was swapped' } },
  { id: 'out-proto-tamper',     type: 'outcome', position: { x: col(5), y: LANE.out +  3 * VSTACK.out }, data: { label: 'Blocked: prototype_tampered',   kind: 'blocked', reason: 'Element / Document / EventTarget prototype methods modified since boot' } },
  { id: 'out-adblock',          type: 'outcome', position: { x: col(5), y: LANE.out +  4 * VSTACK.out }, data: { label: 'Blocked: adblock_required',     kind: 'blocked', reason: 'ad request blocked by client; ads must load for monetization' } },
  { id: 'out-iframe',           type: 'outcome', position: { x: col(5), y: LANE.out +  5 * VSTACK.out }, data: { label: 'Blocked: iframe_embed',         kind: 'blocked', reason: 'page rendered inside an iframe; framing not permitted' } },
  { id: 'out-webdriver',        type: 'outcome', position: { x: col(5), y: LANE.out +  6 * VSTACK.out }, data: { label: 'Blocked: automation_score',     kind: 'blocked', reason: 'WebDriver + timing + tampermonkey combined score ≥ 0.85 threshold' } },
  { id: 'out-timing-anomaly',   type: 'outcome', position: { x: col(5), y: LANE.out +  7 * VSTACK.out }, data: { label: 'Blocked: timing_anomaly',       kind: 'blocked', reason: '[bootstrap → mousemove → click] timing matches scripted pattern' } },
  { id: 'out-canvas-spoof',     type: 'outcome', position: { x: col(5), y: LANE.out +  8 * VSTACK.out }, data: { label: 'Blocked: canvas_spoof',         kind: 'blocked', reason: 'canvas fingerprint deviates from known baselines — likely headless or fingerprint-randomizer' } },
  { id: 'out-tampermonkey',     type: 'outcome', position: { x: col(5), y: LANE.out +  9 * VSTACK.out }, data: { label: 'Blocked: userscript_score',     kind: 'blocked', reason: 'GM_*/unsafeWindow surface + another soft signal pushed score over threshold' } },

  // - pre-checks failure outcomes (Phase C, col 8) - \\
  // - captcha outcome fires at /bootstrap (entry gate), not /start. shown here in col 8 for     - \\
  // - layout reasons — really lives one phase upstream.                                          - \\
  { id: 'out-captcha',          type: 'outcome', position: { x: col(8), y: LANE.out + 0 * VSTACK.out }, data: { label: 'Blocked: captcha_failed',       kind: 'blocked', reason: 'Cloudflare Turnstile siteverify returned FALSE at /bootstrap (entry gate). 403 CAPTCHA_REQUIRED → visitor never sees the policy blob.' } },
  { id: 'out-vpn',              type: 'outcome', position: { x: col(8), y: LANE.out + 1 * VSTACK.out }, data: { label: 'Blocked: vpn_blocked',          kind: 'blocked', reason: 'ip-api flags proxy=true OR hosting=true, OR ASN matches our datacenter/VPN-host blocklist. gated on r.block_vpn. graceful-fallback when ip-api is unreachable.' } },
  { id: 'out-country',          type: 'outcome', position: { x: col(8), y: LANE.out + 2 * VSTACK.out }, data: { label: 'Blocked: country_blocked',      kind: 'blocked', reason: 'cf-ipcountry header matches reward.blocked_countries' } },
  { id: 'out-cooldown',         type: 'outcome', position: { x: col(8), y: LANE.out + 3 * VSTACK.out }, data: { label: 'Blocked: cooldown_active',      kind: 'blocked', reason: 'previous reward_clicks row WITH status="completed" still within cooldown window. abandoned/blocked attempts do NOT trigger cooldown — only successful key issuance does.' } },
  { id: 'out-daily-cap',        type: 'outcome', position: { x: col(8), y: LANE.out + 4 * VSTACK.out }, data: { label: 'Blocked: daily_cap',            kind: 'blocked', reason: 'reward.max_keys_per_day reached for the period' } },
  { id: 'out-rate-limited',     type: 'outcome', position: { x: col(8), y: LANE.out + 5 * VSTACK.out }, data: { label: 'Blocked: rate_limited',         kind: 'blocked', reason: 'leaky-bucket: > 5 /start requests in 10 s window' } },
  { id: 'out-blacklist',        type: 'outcome', position: { x: col(8), y: LANE.out + 6 * VSTACK.out }, data: { label: 'Blocked: blacklisted',          kind: 'blocked', reason: 'visitor_id / ip_hash / ASN present in reward_blacklist' } },
  { id: 'out-asn-bypass',       type: 'outcome', position: { x: col(8), y: LANE.out + 7 * VSTACK.out }, data: { label: 'Blocked: asn_reputation',       kind: 'blocked', reason: 'ASN matches known bypass-as-a-service infra + another soft signal' } },
  // - incognito gate added with the custom client-fingerprint. heuristic: navigator.storage.    - \\
  // - estimate().quota < 1 GiB ≈ private mode (Chrome ~120 MB, Firefox ~10 MB in private).      - \\
  { id: 'out-incognito',        type: 'outcome', position: { x: col(8), y: LANE.out + 8 * VSTACK.out }, data: { label: 'Blocked: incognito',            kind: 'blocked', reason: 'storage.estimate().quota < 1 GiB → likely private/incognito session. gated on r.block_incognito. body field is_incognito sourced from app/r/[slug]/_fingerprint.ts.' } },

  // - server-defense failure outcomes (Phase E, col 13) - \\
  { id: 'out-bad-sig',          type: 'outcome', position: { x: col(13), y: LANE.out + 0 * VSTACK.out }, data: { label: 'Blocked: bad_signature',       kind: 'blocked', reason: 'callback HMAC mismatch — request tampered with' } },
  { id: 'out-ip-drift',         type: 'outcome', position: { x: col(13), y: LANE.out + 1 * VSTACK.out }, data: { label: 'Blocked: ip_drift',            kind: 'blocked', reason: 'callback IP ≠ /start IP — likely bypass farm proxying' } },
  { id: 'out-vis-drift',        type: 'outcome', position: { x: col(13), y: LANE.out + 2 * VSTACK.out }, data: { label: 'Blocked: visitor_drift',       kind: 'blocked', reason: 'FingerprintJS visitor_id changed between /start and /callback' } },
  { id: 'out-replay',           type: 'outcome', position: { x: col(13), y: LANE.out + 3 * VSTACK.out }, data: { label: 'Blocked: replay',              kind: 'blocked', reason: 'click_token + hash already consumed; nonce store rejected' } },
  { id: 'out-too-fast',         type: 'outcome', position: { x: col(13), y: LANE.out + 4 * VSTACK.out }, data: { label: 'Blocked: too_fast',            kind: 'blocked', reason: 'callback arrived < 2 s after /step redirect; no real ad watch' } },
  { id: 'out-header-mismatch',  type: 'outcome', position: { x: col(13), y: LANE.out + 5 * VSTACK.out }, data: { label: 'Blocked: header_mismatch',     kind: 'blocked', reason: 'UA / sec-ch-ua / Accept-Encoding hash at /callback ≠ /start' } },
  { id: 'out-session-window',   type: 'outcome', position: { x: col(13), y: LANE.out + 6 * VSTACK.out }, data: { label: 'Blocked: session_window',      kind: 'blocked', reason: 'total flow time outside [4 s, 30 min] — speedrun or stale replay' } },
  { id: 'out-double-completion',type: 'outcome', position: { x: col(13), y: LANE.out + 7 * VSTACK.out }, data: { label: 'Blocked: double_completion',   kind: 'blocked', reason: 'idempotency_key already present in reward_completions; replay or race' } },

  // - provider-verify failure (Phase E, col 15) - \\
  { id: 'out-bypass',           type: 'outcome', position: { x: col(15), y: LANE.out + 0 * VSTACK.out }, data: { label: 'Blocked: bypass_detected',     kind: 'blocked', reason: 'provider anti-bypass API returned FALSE on the hash' } },
  { id: 'out-provider-down',    type: 'outcome', position: { x: col(15), y: LANE.out + 1 * VSTACK.out }, data: { label: 'Blocked: provider_unreachable',kind: 'blocked', reason: 'all 3 providers returned 5xx within retry window — checkout-blocked, not visitor fault' } },

  // - abandoned (Phase D, col 11) - \\
  { id: 'out-abandoned',        type: 'outcome', position: { x: col(11), y: LANE.out + 0 * VSTACK.out }, data: { label: 'Abandoned',                    kind: 'abandoned', reason: 'visitor closed tab on provider page; click expires after 30 min' } },

  // - OAuth failure (Phase G, col 20) - \\
  { id: 'out-oauth-failed',     type: 'outcome', position: { x: col(20), y: LANE.out + 0 * VSTACK.out }, data: { label: 'Blocked: oauth_failed',        kind: 'blocked', reason: 'Discord JWT signature invalid OR state cookie mismatch (CSRF)' } },

]

// =============================================================================
// edges — transitions between nodes, organized by phase
// =============================================================================
export const FLOW_EDGES: Edge<FlowEdgeData>[] = [

  // - Phase A: visitor → browser → landing → entry-gate modal → /bootstrap → decrypt → render - \\
  { id: 'e-vis-browser',       source: 'visitor',       target: 'browser',           label: 'click "Get Key"',         data: { kind: 'request' } },
  { id: 'e-browser-bootstrap', source: 'browser',       target: 'api-bootstrap',     label: 'GET /r/<slug>',           data: { kind: 'request' } },
  { id: 'e-boot-turnstile',    source: 'api-bootstrap', target: 'ext-turnstile',     label: 'mount widget in modal',   data: { kind: 'external' } },
  { id: 'e-boot-fp',           source: 'api-bootstrap', target: 'ext-fingerprintjs', label: 'compute visitor_id',      data: { kind: 'external' } },
  { id: 'e-boot-browser',      source: 'api-bootstrap', target: 'browser',           label: '200 HTML + entry-gate',   data: { kind: 'response' } },
  // - entry-gate confirmed → client fetches /bootstrap data with X-Aegis-Turnstile header. - \\
  { id: 'e-browser-bootdata',  source: 'browser',           target: 'api-bootstrap-data', label: 'GET + X-Aegis-Turnstile',data: { kind: 'request' } },
  { id: 'e-bootdata-turn',     source: 'api-bootstrap-data', target: 'ext-turnstile',      label: 'siteverify',             data: { kind: 'external' } },
  { id: 'e-bootdata-browser',  source: 'api-bootstrap-data', target: 'browser',            label: 'encrypted policy blob',  data: { kind: 'response' } },

  // - Phase B: 12 client probes fire in parallel - \\
  { id: 'e-browser-cs-fn',  source: 'browser', target: 'cs-native-fn-integrity', label: 'snapshot',  data: { kind: 'request' } },
  { id: 'e-browser-cs-hp',  source: 'browser', target: 'cs-honeypot',            label: 'embed',     data: { kind: 'request' } },
  { id: 'e-browser-cs-ha',  source: 'browser', target: 'cs-handler-attribution', label: 'sign',      data: { kind: 'request' } },
  { id: 'e-browser-cs-pt',  source: 'browser', target: 'cs-prototype-tamper',    label: 'snapshot',  data: { kind: 'request' } },
  { id: 'e-browser-cs-ab',  source: 'browser', target: 'cs-adblock',             label: 'probe',     data: { kind: 'request' } },
  { id: 'e-browser-cs-if',  source: 'browser', target: 'cs-iframe',              label: 'probe',     data: { kind: 'request' } },
  { id: 'e-browser-cs-wd',  source: 'browser', target: 'cs-webdriver',           label: 'probe',     data: { kind: 'request' } },
  { id: 'e-browser-cs-tf',  source: 'browser', target: 'cs-timing-fingerprint',  label: 'observe',   data: { kind: 'request' } },
  { id: 'e-browser-cs-can', source: 'browser', target: 'cs-canvas-fp',           label: 'render',    data: { kind: 'request' } },
  { id: 'e-browser-cs-tm',  source: 'browser', target: 'cs-tampermonkey',        label: 'probe',     data: { kind: 'request' } },

  // - all 12 probes feed the client-defense score aggregator - \\
  { id: 'e-cs-fn-d',  source: 'cs-native-fn-integrity', target: 'd-client-defense', data: { kind: 'branch-ok' } },
  { id: 'e-cs-hp-d',  source: 'cs-honeypot',            target: 'd-client-defense', data: { kind: 'branch-ok' } },
  { id: 'e-cs-ha-d',  source: 'cs-handler-attribution', target: 'd-client-defense', data: { kind: 'branch-ok' } },
  { id: 'e-cs-pt-d',  source: 'cs-prototype-tamper',    target: 'd-client-defense', data: { kind: 'branch-ok' } },
  { id: 'e-cs-ab-d',  source: 'cs-adblock',             target: 'd-client-defense', data: { kind: 'branch-ok' } },
  { id: 'e-cs-if-d',  source: 'cs-iframe',              target: 'd-client-defense', data: { kind: 'branch-ok' } },
  { id: 'e-cs-wd-d',  source: 'cs-webdriver',           target: 'd-client-defense', data: { kind: 'branch-ok' } },
  { id: 'e-cs-tf-d',  source: 'cs-timing-fingerprint',  target: 'd-client-defense', data: { kind: 'branch-ok' } },
  { id: 'e-cs-can-d', source: 'cs-canvas-fp',           target: 'd-client-defense', data: { kind: 'branch-ok' } },
  { id: 'e-cs-tm-d',  source: 'cs-tampermonkey',        target: 'd-client-defense', data: { kind: 'branch-ok' } },

  // - d-client-defense → outcomes (hard probes fan to specific outcomes; soft probes aggregate) - \\
  { id: 'e-d-cs-out-fn',  source: 'd-client-defense', target: 'out-fn-hook',         label: 'hard · fn hook',        data: { kind: 'branch-fail' } },
  { id: 'e-d-cs-out-hp',  source: 'd-client-defense', target: 'out-honeypot',        label: 'hard · honeypot',       data: { kind: 'branch-fail' } },
  { id: 'e-d-cs-out-ha',  source: 'd-client-defense', target: 'out-handler-tamper',  label: 'hard · handler swap',   data: { kind: 'branch-fail' } },
  { id: 'e-d-cs-out-pt',  source: 'd-client-defense', target: 'out-proto-tamper',    label: 'hard · proto tamper',   data: { kind: 'branch-fail' } },
  { id: 'e-d-cs-out-ab',  source: 'd-client-defense', target: 'out-adblock',         label: 'hard · adblock',        data: { kind: 'branch-fail' } },
  { id: 'e-d-cs-out-if',  source: 'd-client-defense', target: 'out-iframe',          label: 'hard · iframe',         data: { kind: 'branch-fail' } },
  { id: 'e-d-cs-out-wd',  source: 'd-client-defense', target: 'out-webdriver',       label: 'soft agg · automation', data: { kind: 'branch-fail' } },
  { id: 'e-d-cs-out-tf',  source: 'd-client-defense', target: 'out-timing-anomaly',  label: 'soft agg · timing',     data: { kind: 'branch-fail' } },
  { id: 'e-d-cs-out-can', source: 'd-client-defense', target: 'out-canvas-spoof',    label: 'soft agg · canvas',     data: { kind: 'branch-fail' } },
  { id: 'e-d-cs-out-tm',  source: 'd-client-defense', target: 'out-tampermonkey',    label: 'soft agg · userscript', data: { kind: 'branch-fail' } },
  { id: 'e-d-cs-start',   source: 'd-client-defense', target: 'api-start',           label: 'pass · POST /start',    data: { kind: 'branch-ok' } },

  // - Phase C: /start → external services + server preflight                                  - \\
  // - Turnstile is NOT called here — already siteverified at /bootstrap. JA3 + ip-api remain.   - \\
  { id: 'e-start-cf',    source: 'api-start', target: 'ext-cloudflare',    label: 'JA3 / Bot Mgmt', data: { kind: 'external' } },
  { id: 'e-start-ipqs',  source: 'api-start', target: 'ext-ipqs',          label: 'check ip',       data: { kind: 'external' } },
  { id: 'e-start-bl',    source: 'api-start', target: 'sv-blacklist',      label: 'check',          data: { kind: 'request' } },
  { id: 'e-start-rate',  source: 'api-start', target: 'sv-rate-limit',     label: 'check',          data: { kind: 'request' } },
  { id: 'e-start-asn',   source: 'api-start', target: 'sv-asn-reputation', label: 'lookup',         data: { kind: 'request' } },
  { id: 'e-bl-d',        source: 'sv-blacklist',      target: 'd-pre-checks', data: { kind: 'branch-ok' } },
  { id: 'e-rate-d',      source: 'sv-rate-limit',     target: 'd-pre-checks', data: { kind: 'branch-ok' } },
  { id: 'e-asn-d',       source: 'sv-asn-reputation', target: 'd-pre-checks', data: { kind: 'branch-ok' } },
  { id: 'e-start-d',     source: 'api-start',         target: 'd-pre-checks', label: 'gate', data: { kind: 'request' } },

  // - d-pre-checks failure branches - \\
  { id: 'e-d-pre-captcha',  source: 'd-pre-checks', target: 'out-captcha',      label: 'fail · turnstile',   data: { kind: 'branch-fail' } },
  { id: 'e-d-pre-vpn',      source: 'd-pre-checks', target: 'out-vpn',          label: 'fail · vpn',         data: { kind: 'branch-fail' } },
  { id: 'e-d-pre-country',  source: 'd-pre-checks', target: 'out-country',      label: 'fail · country',     data: { kind: 'branch-fail' } },
  { id: 'e-d-pre-cooldown', source: 'd-pre-checks', target: 'out-cooldown',     label: 'fail · cooldown',    data: { kind: 'branch-fail' } },
  { id: 'e-d-pre-cap',      source: 'd-pre-checks', target: 'out-daily-cap',    label: 'fail · daily cap',   data: { kind: 'branch-fail' } },
  { id: 'e-d-pre-rate',     source: 'd-pre-checks', target: 'out-rate-limited', label: 'fail · rate limit',  data: { kind: 'branch-fail' } },
  { id: 'e-d-pre-bl',       source: 'd-pre-checks', target: 'out-blacklist',    label: 'fail · blacklisted', data: { kind: 'branch-fail' } },
  { id: 'e-d-pre-asn',      source: 'd-pre-checks', target: 'out-asn-bypass',   label: 'fail · ASN agg',     data: { kind: 'branch-fail' } },
  { id: 'e-d-pre-inc',      source: 'd-pre-checks', target: 'out-incognito',    label: 'fail · incognito',   data: { kind: 'branch-fail' } },
  { id: 'e-d-pre-clicks',   source: 'd-pre-checks', target: 'db-clicks',        label: 'pass · INSERT in_progress', data: { kind: 'db-write' } },
  { id: 'e-clicks-step',    source: 'db-clicks',    target: 'api-step',         label: 'click_token',        data: { kind: 'db-write' } },

  // - Phase D: /step → providers (visitor watches the ad) - \\
  { id: 'e-step-linkv', source: 'api-step', target: 'prov-linkvertise', label: '302 (1st cp)', data: { kind: 'redirect' } },
  { id: 'e-step-wi',    source: 'api-step', target: 'prov-workink',     label: '302 (2nd cp)', data: { kind: 'redirect' } },
  { id: 'e-step-ll',    source: 'api-step', target: 'prov-lootlabs',    label: '302 (alt)',    data: { kind: 'redirect' } },
  { id: 'e-linkv-cbck', source: 'prov-linkvertise', target: 'api-callback', label: 'redirect ?hash=…',  data: { kind: 'redirect' } },
  { id: 'e-wi-cbck',    source: 'prov-workink',     target: 'api-callback', label: 'redirect ?key={TOKEN}', data: { kind: 'redirect' } },
  { id: 'e-ll-cbck',    source: 'prov-lootlabs',    target: 'api-callback', label: 'redirect to encrypted-dest /ads/callback/<X>/<Y>', data: { kind: 'redirect' } },
  // - Lootlabs ALSO fires a server-to-server postback in parallel with the user redirect.    - \\
  // - lands at /ads/postback/<owner_token> with click_id=&ip=&unique_id=. the api-callback     - \\
  // - adapter polls reward_postbacks for the matching row (up to 8s) before deciding verify.   - \\
  { id: 'e-ll-postback', source: 'prov-lootlabs', target: 'api-postback', label: 'S2S postback', data: { kind: 'external' } },
  { id: 'e-postback-db', source: 'api-postback',  target: 'db-postbacks', label: 'INSERT (idempotent on UNIQUE provider+unique_id)', data: { kind: 'db-write' } },
  { id: 'e-linkv-abandon', source: 'prov-linkvertise', target: 'out-abandoned', label: 'tab closed', data: { kind: 'branch-fail' } },

  // - Phase E: /callback runs 8 server-side anti-bypass probes - \\
  { id: 'e-cbck-hmac',   source: 'api-callback', target: 'sv-hmac',                  label: 'verify', data: { kind: 'request' } },
  { id: 'e-cbck-ip',     source: 'api-callback', target: 'sv-ip-binding',            label: 'verify', data: { kind: 'request' } },
  { id: 'e-cbck-vis',    source: 'api-callback', target: 'sv-vis-binding',           label: 'verify', data: { kind: 'request' } },
  { id: 'e-cbck-replay', source: 'api-callback', target: 'sv-replay',                label: 'verify', data: { kind: 'request' } },
  { id: 'e-cbck-tmin',   source: 'api-callback', target: 'sv-time-min',              label: 'verify', data: { kind: 'request' } },
  { id: 'e-cbck-hdr',    source: 'api-callback', target: 'sv-header-consistency',    label: 'verify', data: { kind: 'request' } },
  { id: 'e-cbck-wnd',    source: 'api-callback', target: 'sv-session-window',        label: 'verify', data: { kind: 'request' } },
  { id: 'e-cbck-idem',   source: 'api-callback', target: 'sv-completion-idempotency',label: 'verify', data: { kind: 'request' } },

  // - 8 probes feed d-server-defense - \\
  { id: 'e-sv-hmac-d',   source: 'sv-hmac',                  target: 'd-server-defense', data: { kind: 'branch-ok' } },
  { id: 'e-sv-ip-d',     source: 'sv-ip-binding',            target: 'd-server-defense', data: { kind: 'branch-ok' } },
  { id: 'e-sv-vis-d',    source: 'sv-vis-binding',           target: 'd-server-defense', data: { kind: 'branch-ok' } },
  { id: 'e-sv-replay-d', source: 'sv-replay',                target: 'd-server-defense', data: { kind: 'branch-ok' } },
  { id: 'e-sv-tmin-d',   source: 'sv-time-min',              target: 'd-server-defense', data: { kind: 'branch-ok' } },
  { id: 'e-sv-hdr-d',    source: 'sv-header-consistency',    target: 'd-server-defense', data: { kind: 'branch-ok' } },
  { id: 'e-sv-wnd-d',    source: 'sv-session-window',        target: 'd-server-defense', data: { kind: 'branch-ok' } },
  { id: 'e-sv-idem-d',   source: 'sv-completion-idempotency',target: 'd-server-defense', data: { kind: 'branch-ok' } },

  // - d-server-defense failure outcomes - \\
  { id: 'e-d-sv-sig',   source: 'd-server-defense', target: 'out-bad-sig',         label: 'fail · hmac mismatch',  data: { kind: 'branch-fail' } },
  { id: 'e-d-sv-ip',    source: 'd-server-defense', target: 'out-ip-drift',        label: 'fail · ip drift',       data: { kind: 'branch-fail' } },
  { id: 'e-d-sv-vis',   source: 'd-server-defense', target: 'out-vis-drift',       label: 'fail · visitor drift',  data: { kind: 'branch-fail' } },
  { id: 'e-d-sv-repl',  source: 'd-server-defense', target: 'out-replay',          label: 'fail · replayed',       data: { kind: 'branch-fail' } },
  { id: 'e-d-sv-fast',  source: 'd-server-defense', target: 'out-too-fast',        label: 'fail · < 2 s',          data: { kind: 'branch-fail' } },
  { id: 'e-d-sv-hdr',   source: 'd-server-defense', target: 'out-header-mismatch', label: 'fail · header drift',   data: { kind: 'branch-fail' } },
  { id: 'e-d-sv-wnd',   source: 'd-server-defense', target: 'out-session-window',  label: 'fail · time window',    data: { kind: 'branch-fail' } },
  { id: 'e-d-sv-idem',  source: 'd-server-defense', target: 'out-double-completion', label: 'fail · duplicate',    data: { kind: 'branch-fail' } },
  { id: 'e-d-sv-bl',    source: 'd-server-defense', target: 'db-blacklist',        label: 'fail · INSERT bl row',  data: { kind: 'db-write' } },

  // - pass server-defense → call provider AB API → d-verify-provider - \\
  { id: 'e-d-sv-pab-l', source: 'd-server-defense', target: 'pab-linkv',     label: 'POST anti_bypassing',            data: { kind: 'external' } },
  { id: 'e-d-sv-pab-w', source: 'd-server-defense', target: 'pab-workink',   label: 'GET isValid',                    data: { kind: 'external' } },
  // - Lootlabs adapter only runs when provider_flags.lootlabs_advanced=true. Basic-only mode    - \\
  // - skips this branch entirely and trusts the encrypted-redirect landing as completion proof.  - \\
  { id: 'e-d-sv-pab-x', source: 'd-server-defense', target: 'pab-lootlabs',  label: 'dispatch (advanced only)',       data: { kind: 'request' } },
  // - Lootlabs advanced mode reads from our OWN reward_postbacks table — no outbound HTTP call. - \\
  { id: 'e-pab-x-db',   source: 'pab-lootlabs',     target: 'db-postbacks',    label: 'SELECT unconsumed; UPDATE consumed_at', data: { kind: 'db-write' } },
  { id: 'e-pab-l-d',    source: 'pab-linkv',        target: 'd-verify-provider', label: 'TRUE / FALSE / Invalid token', data: { kind: 'external-resp' } },
  { id: 'e-pab-w-d',    source: 'pab-workink',      target: 'd-verify-provider', label: '{ valid, deleted, info }',     data: { kind: 'external-resp' } },
  { id: 'e-pab-x-d',    source: 'pab-lootlabs',     target: 'd-verify-provider', label: 'verified (postback row found)', data: { kind: 'external-resp' } },

  // - provider failover sidecar (only on 5xx) - \\
  { id: 'e-cbck-fover', source: 'api-callback',     target: 'd-provider-failover', label: '5xx?',     data: { kind: 'branch-fail' } },
  { id: 'e-fover-pstat',source: 'd-provider-failover', target: 'db-provider-status', label: 'read',   data: { kind: 'db-write' } },
  { id: 'e-fover-step', source: 'd-provider-failover', target: 'api-step',      label: 'retry · alt provider', data: { kind: 'branch-ok' } },
  { id: 'e-fover-out',  source: 'd-provider-failover', target: 'out-provider-down', label: 'all down', data: { kind: 'branch-fail' } },

  // - d-verify-provider branches - \\
  { id: 'e-d-ver-bp',   source: 'd-verify-provider', target: 'out-bypass',    label: 'FALSE',         data: { kind: 'branch-fail' } },
  { id: 'e-d-ver-bl',   source: 'd-verify-provider', target: 'db-blacklist',  label: 'FALSE · log',   data: { kind: 'db-write' } },
  { id: 'e-d-ver-comp', source: 'd-verify-provider', target: 'db-completions',label: 'TRUE · INSERT', data: { kind: 'db-write' } },
  { id: 'e-d-ver-receipt', source: 'd-verify-provider', target: 'sv-receipt-signed', label: 'TRUE · receipt', data: { kind: 'request' } },

  // - Phase F: completions → more-cp - \\
  { id: 'e-comp-more', source: 'db-completions', target: 'd-more-cp', label: 'advance', data: { kind: 'db-write' } },
  { id: 'e-more-step', source: 'd-more-cp',      target: 'api-step',  label: 'yes · loop',     data: { kind: 'branch-ok' } },
  { id: 'e-more-disc', source: 'd-more-cp',      target: 'd-discord', label: 'no  · last cp',  data: { kind: 'branch-ok' } },

  // - Phase G: Discord OAuth proper sequence - \\
  { id: 'e-disc-yes',     source: 'd-discord',         target: 'api-oauth-redirect', label: 'yes · OAuth required',   data: { kind: 'branch-ok' } },
  { id: 'e-disc-no',      source: 'd-discord',         target: 'api-finish',         label: 'no  · skip',             data: { kind: 'branch-ok' } },
  { id: 'e-oauth-disc',   source: 'api-oauth-redirect',target: 'ext-discord-oauth',  label: '302 authorize',          data: { kind: 'redirect' } },
  { id: 'e-disc-back',    source: 'ext-discord-oauth', target: 'api-oauth-callback', label: 'redirect ?code=',        data: { kind: 'redirect' } },
  { id: 'e-cb-jwt',       source: 'api-oauth-callback',target: 'sv-oauth-jwt-validate', label: 'exchange + verify',  data: { kind: 'request' } },
  { id: 'e-jwt-dusers',   source: 'sv-oauth-jwt-validate', target: 'db-discord-users', label: 'UPSERT',              data: { kind: 'db-write' } },
  { id: 'e-jwt-finish',   source: 'sv-oauth-jwt-validate', target: 'api-finish',     label: 'pass · jwt attached',    data: { kind: 'branch-ok' } },
  { id: 'e-jwt-fail',     source: 'sv-oauth-jwt-validate', target: 'out-oauth-failed', label: 'fail · jwt invalid',   data: { kind: 'branch-fail' } },

  // - /finish → users INSERT (with key_note attribution) → success terminal. rewards flow ends. - \\
  { id: 'e-finish-users',  source: 'api-finish', target: 'db-users',    label: 'INSERT user_key + key_note="Reward - <id>"', data: { kind: 'db-write' } },
  { id: 'e-users-success', source: 'db-users',   target: 'out-success', label: '302 /r/<slug>/done?ct=<click_token>',         data: { kind: 'terminal' } },

]
