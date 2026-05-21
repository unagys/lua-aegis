'use client'

import Link from 'next/link'
import { AltArrowLeft } from '@solar-icons/react'
import { DevFlowCanvas } from '../_shared/canvas'
import { SYSTEM_NODES, SYSTEM_EDGES } from './flow-data'

// - concept page: React Flow topology at top + supporting text below. Explains what each package - \\
// - does, how data flows across them, and where every cache + retention boundary lives.            - \\

function SectionHeader({ kicker, title }: { kicker: string; title: string }) {
  return (
    <div className="mt-12 mb-4">
      <div className="text-[10px] font-mono uppercase tracking-widest text-violet-300/70">{kicker}</div>
      <h2 className="text-xl font-semibold text-white tracking-tight mt-1">{title}</h2>
    </div>
  )
}

function Badge({ children, color = 'violet' }: { children: React.ReactNode; color?: 'violet' | 'emerald' | 'sky' | 'amber' | 'rose' | 'slate' }) {
  const cls = {
    violet : 'bg-violet-500/15 text-violet-300 ring-violet-400/30',
    emerald: 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/30',
    sky    : 'bg-sky-500/15 text-sky-300 ring-sky-400/30',
    amber  : 'bg-amber-500/15 text-amber-300 ring-amber-400/30',
    rose   : 'bg-rose-500/15 text-rose-300 ring-rose-400/30',
    slate  : 'bg-slate-500/15 text-slate-300 ring-slate-400/30',
  }[color]
  return <span className={`inline-block text-[10px] font-mono px-1.5 py-0.5 rounded ring-1 ${cls}`}>{children}</span>
}

export default function SystemOverviewPage() {

  return (
    <div className="pt-8 pb-16 px-6 md:px-10 lg:px-14">

      <div className="max-w-4xl mx-auto">

        <Link href="/development" className="inline-flex items-center gap-1 text-[12px] text-white/55 hover:text-white/85 mb-6">
          <AltArrowLeft size={14} weight="Bold" /> dev hub
        </Link>

        <h1 className="text-3xl font-semibold tracking-tight text-white">System Overview</h1>
        <p className="text-[14px] text-white/65 mt-2 leading-relaxed">
          Three packages, one product. lua-aegis is a Roblox script protection +
          ad-reward platform. This page is the mental model — what each piece does, how
          data flows, where the boundaries are.
        </p>

        {/* - flow canvas: 3-package + external services topology - */}
        <div className="mt-8">
          <DevFlowCanvas nodes={SYSTEM_NODES} edges={SYSTEM_EDGES} height={620} />
        </div>

        {/* ─────────── PACKAGES ─────────── */}
        <SectionHeader kicker="01" title="Packages" />
        <div className="space-y-3">
          <div className="rounded-xl bg-linear-to-b from-[#161618] to-[#0e0e10] p-4 ring-1 ring-white/8">
            <div className="flex items-center gap-2">
              <Badge color="violet">lua-aegis/</Badge>
              <span className="text-[13px] text-white">Next.js 15 server + dashboard + loader infra</span>
            </div>
            <p className="text-[12px] text-white/65 mt-2 leading-relaxed">
              The brain. Hosts: dashboard UI for owners, REST API (v3/v4/v8/v9 controllers),
              loader serving (<code className="font-mono text-white/85">/scripts/v4/loaders/[id].lua</code>),
              ad-reward visitor flow (<code className="font-mono text-white/85">{'/r/<slug>'}</code>),
              WebSocket server (<code className="font-mono text-white/85">server.ts</code>), pg_cron-scheduled purges.
              Uses Supabase (Postgres) + Cloudflare R2 (script blobs) + Redis (caches) + Discord OAuth.
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Badge color="slate">controller/v3/*</Badge>
              <Badge color="slate">controller/v9/*</Badge>
              <Badge color="slate">core/database/dal/*</Badge>
              <Badge color="slate">core/cache/*</Badge>
              <Badge color="slate">core/security/userscript_defense.ts</Badge>
            </div>
          </div>

          <div className="rounded-xl bg-linear-to-b from-[#161618] to-[#0e0e10] p-4 ring-1 ring-white/8">
            <div className="flex items-center gap-2">
              <Badge color="emerald">lua-aegis-bot/</Badge>
              <span className="text-[13px] text-white">Admin Discord bot (owner-facing)</span>
            </div>
            <p className="text-[12px] text-white/65 mt-2 leading-relaxed">
              For project owners. Slash commands like <code className="font-mono text-emerald-300">/key</code>{' '}
              (create / revoke / list), <code className="font-mono text-emerald-300">/invite</code>,{' '}
              <code className="font-mono text-emerald-300">/ping</code>. Talks to lua-aegis over HTTP via
              <code className="font-mono text-white/85"> integrations/api/aegis.api.ts</code> (Bearer API key).
            </p>
          </div>

          <div className="rounded-xl bg-linear-to-b from-[#161618] to-[#0e0e10] p-4 ring-1 ring-white/8">
            <div className="flex items-center gap-2">
              <Badge color="sky">lua-aegis-user-bot/</Badge>
              <span className="text-[13px] text-white">Customer-facing Discord bot</span>
            </div>
            <p className="text-[12px] text-white/65 mt-2 leading-relaxed">
              For script buyers. Whitelist panel (button-driven), session list,
              key validation. Each guild has its own config (Supabase-stored). Talks to
              lua-aegis via <code className="font-mono text-white/85">integrations/api/lua_aegis.api.ts</code>.
            </p>
          </div>
        </div>

        {/* ─────────── HIGH-LEVEL FLOW ─────────── */}
        <SectionHeader kicker="02" title="End-to-end flow" />
        <pre className="text-[11px] font-mono text-white/75 bg-[#0a0a0c] ring-1 ring-white/8 rounded-xl p-4 overflow-x-auto leading-relaxed">{`
  ╭───────────────╮  ad reward  ╭──────────────────╮  key issued  ╭───────────────╮
  │  visitor      │ ─────────▶  │  /r/<slug>       │ ─────────▶   │ users row     │
  │  (browser)    │  /init      │  Turnstile gate  │  /finish     │ key_note='Ad  │
  ╰───────────────╯  /bootstrap │  + 8 probes      │              │ Reward'       │
                                ╰──────────────────╯              ╰───────┬───────╯
                                                                          │
                                                                key + HWID│ binding
                                                                          ▼
  ╭───────────────╮  loader  ╭──────────────────╮  script  ╭───────────────╮
  │ Roblox client │ ──────▶  │ /scripts/v4/     │ ──────▶  │ /api/v9/      │
  │ (executor)    │          │ loaders/<id>.lua │          │ auth_init     │
  ╰───────┬───────╯          ╰──────────────────╯          │ + heartbeat   │
          │                                                ╰───────┬───────╯
          │                                                        │ R2 blob fetch
          │                                                        ▼
          │                                                ╭───────────────╮
          ╰──────  WebSocket /ws/session/<uuid>  ◀────────  │ script_serve  │
                  (ws_token from /v9/auth/start)            │ (AK1 encrypt) │
                                                            ╰───────────────╯

  Two flows. One product. Reward issues a key; whitelist uses it.
`}</pre>

        {/* ─────────── REDIS CACHE STACK ─────────── */}
        <SectionHeader kicker="03" title="Redis cache stack" />
        <p className="text-[12px] text-white/65 leading-relaxed mb-3">
          Every hot read goes through Redis with PG fallback when Redis is unavailable.
          Keyspace by domain:
        </p>
        <div className="rounded-xl bg-[#0a0a0c] ring-1 ring-white/8 p-4 space-y-2 font-mono text-[11px]">
          <div className="flex gap-2 items-baseline">
            <code className="text-violet-300 w-44 shrink-0">nonce:&lt;scope&gt;:&lt;n&gt;</code>
            <span className="text-white/70">SETNX EX — replay protection. 4 scopes: init / start / heartbeat / preload. Round 5.</span>
          </div>
          <div className="flex gap-2 items-baseline">
            <code className="text-violet-300 w-44 shrink-0">sess:row:&lt;id&gt;</code>
            <span className="text-white/70">Full session row + TTL refresh. server.ts WS tick + every heartbeat. Round 6.</span>
          </div>
          <div className="flex gap-2 items-baseline">
            <code className="text-violet-300 w-44 shrink-0">rwd:slug:&lt;slug&gt;</code>
            <span className="text-white/70">reward_row by slug, 5min TTL. Hit at /bootstrap + /start. Round 7.</span>
          </div>
          <div className="flex gap-2 items-baseline">
            <code className="text-violet-300 w-44 shrink-0">rwd:cp:&lt;reward_id&gt;</code>
            <span className="text-white/70">Checkpoints chain. Hit at /step + /callback (×N). Round 7.</span>
          </div>
          <div className="flex gap-2 items-baseline">
            <code className="text-violet-300 w-44 shrink-0">rwd:bl:&lt;reward&gt;:&lt;kind&gt;</code>
            <span className="text-white/70">Blacklist SET (SISMEMBER). Hit 3× per /start. 60s TTL. Round 7.</span>
          </div>
          <div className="flex gap-2 items-baseline">
            <code className="text-violet-300 w-44 shrink-0">rwd:cred:&lt;id&gt;</code>
            <span className="text-white/70">Provider credential. Hit at every /callback. Round 7.</span>
          </div>
          <div className="flex gap-2 items-baseline">
            <code className="text-violet-300 w-44 shrink-0">rwd:active:&lt;reward&gt;:&lt;id&gt;</code>
            <span className="text-white/70">users_active_for_reward — cap counter array, 60s TTL. Round 8.</span>
          </div>
          <div className="flex gap-2 items-baseline">
            <code className="text-violet-300 w-44 shrink-0">script:id:&lt;uuid&gt;</code>
            <span className="text-white/70">script_by_id, 1h TTL. Hit at every /api/v9/auth_init + /script_serve. Round 8.</span>
          </div>
        </div>

        {/* ─────────── EXTERNAL DEPENDENCIES ─────────── */}
        <SectionHeader kicker="04" title="External integrations" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-xl bg-linear-to-b from-[#161618] to-[#0e0e10] p-4 ring-1 ring-white/8">
            <div className="text-[13px] text-white font-medium">Cloudflare</div>
            <div className="text-[11px] text-white/55 mt-1">Free tier · DNS · CDN cache · Turnstile · DDoS shield</div>
            <p className="text-[11px] text-white/65 mt-2 leading-relaxed">
              CDN absorbs /scripts/v4/req/*.luau (long-cache headers prepared). Turnstile
              gates /bootstrap. Bot Management rules optional.
            </p>
          </div>
          <div className="rounded-xl bg-linear-to-b from-[#161618] to-[#0e0e10] p-4 ring-1 ring-white/8">
            <div className="text-[13px] text-white font-medium">Supabase</div>
            <div className="text-[11px] text-white/55 mt-1">Pro tier · Postgres + pg_cron · Auth-less (we manage cookies)</div>
            <p className="text-[11px] text-white/65 mt-2 leading-relaxed">
              8 GB DB tier + 250 GB egress + Pro Micro compute. 12+ pg_cron jobs handle
              all retention. RLS bypassed via service role.
            </p>
          </div>
          <div className="rounded-xl bg-linear-to-b from-[#161618] to-[#0e0e10] p-4 ring-1 ring-white/8">
            <div className="text-[13px] text-white font-medium">Cloudflare R2</div>
            <div className="text-[11px] text-white/55 mt-1">S3-compatible blob storage</div>
            <p className="text-[11px] text-white/65 mt-2 leading-relaxed">
              Script source + obfuscated artifacts live here. Per-loader fetch goes
              through R2 (free egress to CF cache).
            </p>
          </div>
          <div className="rounded-xl bg-linear-to-b from-[#161618] to-[#0e0e10] p-4 ring-1 ring-white/8">
            <div className="text-[13px] text-white font-medium">Discord</div>
            <div className="text-[11px] text-white/55 mt-1">OAuth + bot gateway (2 bots)</div>
            <p className="text-[11px] text-white/65 mt-2 leading-relaxed">
              OAuth used at reward gate (when reward.require_dc_oauth2=true) + dashboard
              login. Bots talk back via /api/v3 over HTTP (no PG access).
            </p>
          </div>
          <div className="rounded-xl bg-linear-to-b from-[#161618] to-[#0e0e10] p-4 ring-1 ring-white/8">
            <div className="text-[13px] text-white font-medium">Ad providers</div>
            <div className="text-[11px] text-white/55 mt-1">Linkvertise · Work.ink · Lootlabs · Demo</div>
            <p className="text-[11px] text-white/65 mt-2 leading-relaxed">
              Each has its own adapter (`core/integrations/rewards/*`). Lootlabs uses
              postback webhooks (S2S); others use redirect-back-with-hash.
            </p>
          </div>
          <div className="rounded-xl bg-linear-to-b from-[#161618] to-[#0e0e10] p-4 ring-1 ring-white/8">
            <div className="text-[13px] text-white font-medium">Redis</div>
            <div className="text-[11px] text-white/55 mt-1">Self-hosted on Hostinger VPS</div>
            <p className="text-[11px] text-white/65 mt-2 leading-relaxed">
              ~$0 marginal cost. ioredis client. PG fallback when down. ~30-50 MB RAM at
              10K concurrent users.
            </p>
          </div>
        </div>

        {/* ─────────── ANTI-BYPASS DEFENSE ─────────── */}
        <SectionHeader kicker="05" title="Anti-bypass posture" />
        <p className="text-[12px] text-white/65 leading-relaxed">
          Reward flow gets 8 server-side probes at <code className="font-mono text-white/85">/ads/callback</code>:{' '}
          sv-hmac, sv-ip-binding, sv-vis-binding, sv-session-window, sv-time-min,
          sv-replay, sv-completion-idempotency, sv-header-consistency. Each is hard
          (immediate block) or soft (contributes to aggregate score ≥ 0.85). Per-click
          aggregate logged to <code className="font-mono text-white/85">reward_signal_log</code> only when
          triggered. See{' '}
          <Link href="/development/defense-catalog" className="text-violet-300 underline underline-offset-4">defense catalog</Link>{' '}
          for the full table.
        </p>

        {/* ─────────── ENV VARS ─────────── */}
        <SectionHeader kicker="06" title="Required env vars" />
        <div className="rounded-xl bg-[#0a0a0c] ring-1 ring-white/8 p-4 font-mono text-[11px] space-y-1">
          <div><code className="text-violet-300">APP_URL</code> <span className="text-white/55"># base URL for reward links + callbacks</span></div>
          <div><code className="text-violet-300">SESSION_SECRET</code> <span className="text-white/55"># 32-byte hex, hash_ip + cookie sign</span></div>
          <div><code className="text-violet-300">BOOTSTRAP_SECRET</code> <span className="text-white/55"># AES-GCM key derivation for /bootstrap blob</span></div>
          <div><code className="text-violet-300">REWARDS_HMAC_SECRET</code> <span className="text-white/55"># sv-hmac probe signing</span></div>
          <div><code className="text-violet-300">REDIS_URL</code> <span className="text-white/55"># optional; PG fallback when unset</span></div>
          <div><code className="text-violet-300">CRON_SECRET</code> <span className="text-white/55"># gates /api/cron/* HTTP endpoints</span></div>
          <div><code className="text-violet-300">TURNSTILE_SECRET_KEY</code> <span className="text-white/55"># server-side siteverify</span></div>
          <div><code className="text-violet-300">NEXT_PUBLIC_TURNSTILE_SITE_KEY</code> <span className="text-white/55"># client widget</span></div>
          <div><code className="text-violet-300">DISCORD_BOT_TOKEN</code> <span className="text-white/55"># JIT discord profile fetcher (round-robin via *_1..32 too)</span></div>
          <div><code className="text-violet-300">SUPABASE_URL</code> + <code className="text-violet-300">SUPABASE_SERVICE_ROLE_KEY</code></div>
          <div><code className="text-violet-300">R2_*</code> <span className="text-white/55"># Cloudflare R2 S3 creds</span></div>
          <div><code className="text-violet-300">TRUSTED_PROXY</code> <span className="text-white/55"># cloudflare | vercel | other; required in prod</span></div>
        </div>

        <SectionHeader kicker="07" title="Further reading" />
        <ul className="space-y-2 text-[13px] text-white/70 leading-relaxed">
          <li>→ <Link href="/development/whitelist-flow" className="text-violet-300 underline">Whitelist Flow</Link> — the v9 script execution path</li>
          <li>→ <Link href="/development/rewards-flow" className="text-violet-300 underline">Rewards Flow</Link> — the ad-reward visitor flow</li>
          <li>→ <Link href="/development/defense-catalog" className="text-violet-300 underline">Defense Catalog</Link> — all anti-bypass probes</li>
          <li>→ <Link href="/development/data-model" className="text-violet-300 underline">Data Model</Link> — every table + retention</li>
          <li>→ <Link href="/development/deployment" className="text-violet-300 underline">Deployment</Link> — production topology + cron inventory</li>
        </ul>

      </div>

    </div>
  )

}