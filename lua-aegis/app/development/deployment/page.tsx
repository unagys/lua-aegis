'use client'

import Link from 'next/link'
import { AltArrowLeft, Bolt, ClockCircle } from '@solar-icons/react'
import { DevFlowCanvas } from '../_shared/canvas'
import { DEPLOY_NODES, DEPLOY_EDGES } from './flow-data'

interface CronJob {
  name        : string
  schedule    : string
  where       : 'pg_cron' | 'gh-actions'
  command     : string
  description : string
}

const __CRONS: CronJob[] = [
  // Reward subsystem
  { name: 'reward-janitor',                schedule: '*/5 * * * *',  where: 'pg_cron',    command: "UPDATE reward_clicks SET status='abandoned' WHERE in_progress > 70min",      description: 'Sweep stale in_progress clicks' },
  { name: 'reward-clicks-purge',           schedule: '45 0 * * *',   where: 'pg_cron',    command: "DELETE reward_clicks differential 2d/7d/30d by status",                       description: 'Differential retention (abandoned/completed/blocked)' },
  { name: 'reward-completions',            schedule: '(cascade)',    where: 'pg_cron',    command: 'auto via FK ON DELETE CASCADE w/ reward_clicks',                              description: 'Auto-cleaned with parent click row' },
  { name: 'reward-signal-log-purge',       schedule: '30 0 * * *',   where: 'pg_cron',    command: 'DELETE reward_signal_log > 14 days old',                                      description: '14-day anti-bypass audit retention' },
  { name: 'reward-postbacks-purge',        schedule: '50 0 * * *',   where: 'pg_cron',    command: 'DELETE reward_postbacks > 90 days old',                                       description: 'Lootlabs S2S callback rows' },
  { name: 'reward-blacklist-purge',        schedule: '55 0 * * *',   where: 'pg_cron',    command: 'DELETE reward_blacklist WHERE expires_at < now()',                            description: 'Time-bound bans (NULL = permanent, untouched)' },
  { name: 'reward-users-purge',            schedule: '5 1 * * *',    where: 'pg_cron',    command: 'DELETE users WHERE reward_id IS NOT NULL AND key_expire < now()-7d',         description: 'Reward-issued keys, 7d post-expire (whitelist users untouched)' },
  { name: 'analytics-rollup',              schedule: '15 0 * * *',   where: 'pg_cron',    command: 'SELECT rollup_reward_analytics_daily()',                                     description: 'Nightly aggregate to reward_analytics_daily' },

  // Exec / whitelist subsystem
  { name: 'purge-expired-sessions',        schedule: '* * * * *',    where: 'pg_cron',    command: 'DELETE sessions WHERE expires_at < epoch(now()) LIMIT 5000',                  description: 'TTL-bounded ephemeral state' },
  { name: 'purge-expired-auth-nonces',     schedule: '* * * * *',    where: 'pg_cron',    command: 'DELETE auth_nonces WHERE expires_at < now() LIMIT 10000',                     description: 'Replay-protection PG fallback (Redis primary)' },
  { name: 'purge-expired-banned-hwids',    schedule: '* * * * *',    where: 'pg_cron',    command: 'DELETE project_banned_hwids WHERE ban_until < now() LIMIT 5000',              description: 'Time-bound HWID bans' },
  { name: 'script-outbound-messages-purge',schedule: '*/15 * * * *', where: 'pg_cron',    command: 'DELETE script_outbound_messages WHERE expires_at < now() LIMIT 10000',        description: 'WS message queue (5min TTL)' },
  { name: 'purge-old-activity',            schedule: '0 * * * *',    where: 'pg_cron',    command: 'DELETE activity WHERE created_at < now()-24h LIMIT 50000',                    description: 'Audit log 24h retention' },
  { name: 'rollup-analytics-monthly',      schedule: '0 3 * * *',    where: 'pg_cron',    command: 'SELECT analytics_rollup_monthly()',                                          description: 'Monthly rollup of analytics' },
]

const __ENV_VARS = [
  // - server / app - \\
  { key: 'NODE_ENV',                       group: 'app',     desc: 'production | development' },
  { key: 'APP_URL',                        group: 'app',     desc: 'base URL for reward links + callbacks' },
  { key: 'NEXT_PUBLIC_PUBLIC_URL',         group: 'app',     desc: 'public-internet-reachable URL (Lootlabs postback)' },
  { key: 'TRUSTED_PROXY',                  group: 'app',     desc: 'cloudflare | vercel | other; REQUIRED in prod' },
  // - secrets - \\
  { key: 'SESSION_SECRET',                 group: 'secret',  desc: '32-byte hex; signs cookies + hash_ip salt' },
  { key: 'BOOTSTRAP_SECRET',               group: 'secret',  desc: 'AES-GCM key derivation for /bootstrap blob' },
  { key: 'REWARDS_HMAC_SECRET',            group: 'secret',  desc: 'signs /ads/callback URLs (sv-hmac probe)' },
  { key: 'CRON_SECRET',                    group: 'secret',  desc: 'gates /api/cron/* HTTP endpoints' },
  { key: 'SCRIPT_HMAC_SECRET',             group: 'secret',  desc: 'script-key validation HMAC' },
  // - external services - \\
  { key: 'SUPABASE_URL',                   group: 'external', desc: 'Supabase Postgres host' },
  { key: 'SUPABASE_SERVICE_ROLE_KEY',      group: 'external', desc: 'bypasses RLS; server-only' },
  { key: 'DATABASE_URL',                   group: 'external', desc: 'PG pooler URL (port 6543) for connection efficiency' },
  { key: 'REDIS_URL',                      group: 'external', desc: 'redis://host:6379; optional (PG fallback when unset)' },
  { key: 'R2_*',                           group: 'external', desc: 'Cloudflare R2 S3 creds: account_id, access_key, secret, bucket' },
  { key: 'TURNSTILE_SECRET_KEY',           group: 'external', desc: 'Cloudflare Turnstile siteverify' },
  { key: 'NEXT_PUBLIC_TURNSTILE_SITE_KEY', group: 'external', desc: 'Turnstile widget (client-side, public-safe)' },
  { key: 'DISCORD_BOT_TOKEN',              group: 'external', desc: 'JIT profile fetch; round-robin via _1..32 too' },
  { key: 'DISCORD_CLIENT_ID',              group: 'external', desc: 'OAuth client ID' },
  { key: 'DISCORD_CLIENT_SECRET',          group: 'external', desc: 'OAuth secret' },
  // - optional / feature flags - \\
  { key: 'REWARDS_USERSCRIPT_DEFENSE',     group: 'flag',    desc: 'shadow | enforce — anti-bypass mode' },
  { key: 'SIGNAL_LOG_VERBOSE',             group: 'flag',    desc: '1 = dump per-probe scores to console.log (tuning)' },
]

export default function DeploymentPage() {
  return (
    <div className="pt-8 pb-16 px-6 md:px-10 lg:px-14">
      <div className="max-w-5xl mx-auto">

        <Link href="/development" className="inline-flex items-center gap-1 text-[12px] text-white/55 hover:text-white/85 mb-6">
          <AltArrowLeft size={14} weight="Bold" /> dev hub
        </Link>

        <h1 className="text-3xl font-semibold tracking-tight text-white">Deployment Topology</h1>
        <p className="text-[14px] text-white/65 mt-2 leading-relaxed">
          Production stack: Hostinger VPS (Next.js + Redis + Discord bots) behind Cloudflare,
          Supabase Pro for Postgres, R2 for script blobs. All cron jobs catalogued below.
        </p>

        <div className="mt-8">
          <DevFlowCanvas nodes={DEPLOY_NODES} edges={DEPLOY_EDGES} height={620} />
        </div>

        <section className="mt-10">
          <div className="text-[10px] font-mono uppercase tracking-widest text-cyan-300/70 mb-2">TOPOLOGY</div>
          <pre className="text-[11px] font-mono text-white/75 bg-[#0a0a0c] ring-1 ring-white/8 rounded-xl p-4 overflow-x-auto leading-relaxed">{`
                              ┌──────────────────────────────┐
                              │       Cloudflare Free        │
                              │  - DNS (orange-cloud proxy)  │
                              │  - CDN cache (CF-CDN-CC)     │
                              │  - Turnstile (CAPTCHA)       │
                              │  - DDoS shield               │
                              └─────────────┬────────────────┘
                                            │ HTTPS
                                            ▼
        ┌───────────────────────────────────────────────────────────────────┐
        │                  Hostinger KVM2 (or KVM4 at scale)                │
        │                                                                   │
        │  ┌─────────────────────────────────────────────────────────────┐  │
        │  │           Next.js 15 (custom server.ts + WS)                │  │
        │  │  /api/v3/*  /api/v9/*  /scripts/v4/*  /r/<slug>  /dashboard │  │
        │  └────────┬──────────────────┬───────────────────┬─────────────┘  │
        │           │                  │                   │                │
        │           ▼                  ▼                   ▼                │
        │   ┌──────────┐    ┌──────────────────┐   ┌──────────────────┐    │
        │   │ Redis    │    │ lua-aegis-bot    │   │ lua-aegis-user-  │    │
        │   │ self-host│    │ (admin Discord)  │   │   bot (customer) │    │
        │   │ ~50MB    │    │ PM2-managed      │   │ PM2-managed      │    │
        │   └──────────┘    └─────────┬────────┘   └─────────┬────────┘    │
        │                             │                      │             │
        └─────────────────────────────┼──────────────────────┼─────────────┘
                                      │ HTTP /api/v3         │ HTTP /api/v3
        ┌─────────────────────────────┴──────────────────────┴─────────────┐
        │                          Discord                                 │
        │                  (gateway + OAuth + REST)                        │
        └──────────────────────────────────────────────────────────────────┘

        ┌────────────────────────────────────────────────────────────────┐
        │                       Supabase Pro                             │
        │   PostgreSQL 17 + pg_cron + pg_net + Realtime (unused)         │
        │   8 GB DB · 250 GB egress · Pro Micro compute · auto-backup    │
        └────────────────────────────┬───────────────────────────────────┘
                                     │
        ┌────────────────────────────┴───────────────────────────────────┐
        │                Cloudflare R2 (S3-compatible)                   │
        │           script source + obfuscated artifacts                 │
        │           free egress to CF cache                              │
        └────────────────────────────────────────────────────────────────┘
`}</pre>
        </section>

        <section className="mt-10">
          <div className="text-[10px] font-mono uppercase tracking-widest text-cyan-300/70 mb-2">SIZING & COST</div>
          <div className="rounded-xl bg-[#0a0a0c] ring-1 ring-white/8 p-4 font-mono text-[11px] overflow-x-auto">
            <div className="grid grid-cols-4 gap-3 text-white/55 mb-2 border-b border-white/10 pb-2">
              <div>scale</div>
              <div>Hostinger</div>
              <div>Supabase</div>
              <div>monthly</div>
            </div>
            <div className="grid grid-cols-4 gap-3 py-1 text-white/85">
              <div>testing / &lt; 1K/day</div>
              <div>KVM2 promo $5</div>
              <div>Pro $25</div>
              <div className="text-white font-semibold">$30-36</div>
            </div>
            <div className="grid grid-cols-4 gap-3 py-1 text-white/85">
              <div>10K reward + 5K conc.</div>
              <div>KVM2 $10</div>
              <div>Pro $25</div>
              <div className="text-white font-semibold">$36</div>
            </div>
            <div className="grid grid-cols-4 gap-3 py-1 text-white/85">
              <div>100K reward + 10K conc.</div>
              <div>KVM2 $10</div>
              <div>Pro $25 (CF absorbs egress)</div>
              <div className="text-white font-semibold">$36</div>
            </div>
            <div className="grid grid-cols-4 gap-3 py-1 text-white/85">
              <div>500K reward + 50K conc.</div>
              <div>KVM4 $20</div>
              <div>Pro $25 + ~$10 over</div>
              <div className="text-white font-semibold">~$55</div>
            </div>
            <div className="grid grid-cols-4 gap-3 py-1 text-white/85">
              <div>1M+ reward + 100K conc.</div>
              <div>KVM4+ or cloud</div>
              <div>Pro + Medium compute $60</div>
              <div className="text-white font-semibold">$120-200</div>
            </div>
          </div>
          <p className="text-[11px] text-white/55 mt-3 leading-relaxed">
            Redis offload (Rounds 6-8) sliding the "egress overage" inflection point from ~10K → ~100K concurrent.
            Real bottleneck at extreme scale = Supabase compute (write rate) and storage growth from
            cumulative whitelist users (only bounded by ~500K customer cap).
          </p>
        </section>

        <section className="mt-10">
          <div className="text-[10px] font-mono uppercase tracking-widest text-cyan-300/70 mb-2 flex items-center gap-2">
            <ClockCircle size={11} weight="Bold" /> CRON INVENTORY · {__CRONS.length} JOBS
          </div>
          <h2 className="text-xl font-semibold text-white mb-3">All scheduled tasks</h2>
          <div className="rounded-xl bg-[#0a0a0c] ring-1 ring-white/8 p-4 font-mono text-[11px] overflow-x-auto">
            <div className="grid grid-cols-[1fr_120px_80px_2fr] gap-3 text-white/55 mb-2 border-b border-white/10 pb-2">
              <div>job</div>
              <div>schedule</div>
              <div>where</div>
              <div>purpose</div>
            </div>
            {__CRONS.map(c => (
              <div key={c.name} className="grid grid-cols-[1fr_120px_80px_2fr] gap-3 py-1.5 text-white/80 border-b border-white/5 last:border-0">
                <div className="text-violet-300">{c.name}</div>
                <div className="text-white/65">{c.schedule}</div>
                <div className={c.where === 'pg_cron' ? 'text-emerald-300' : 'text-sky-300'}>{c.where}</div>
                <div className="text-white/65 leading-tight">{c.description}</div>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-white/55 mt-3 leading-relaxed">
            All purge jobs run inside Postgres via <code className="font-mono text-white/85">pg_cron</code> —
            no HTTP roundtrip, no Vercel/GH Actions dependency. HTTP endpoints under{' '}
            <code className="font-mono text-white/85">/api/cron/*</code> stay as manual-trigger fallbacks.
          </p>
        </section>

        <section className="mt-10">
          <div className="text-[10px] font-mono uppercase tracking-widest text-cyan-300/70 mb-2 flex items-center gap-2">
            <Bolt size={11} weight="Bold" /> ENV CATALOG · {__ENV_VARS.length} VARS
          </div>
          <h2 className="text-xl font-semibold text-white mb-3">Required environment variables</h2>
          <div className="rounded-xl bg-[#0a0a0c] ring-1 ring-white/8 p-4 font-mono text-[11px]">
            {['app', 'secret', 'external', 'flag'].map(group => {
              const items = __ENV_VARS.filter(e => e.group === group)
              const label = group.toUpperCase()
              return (
                <div key={group} className="mb-3 last:mb-0">
                  <div className="text-[9px] text-white/40 uppercase tracking-widest mb-1">{label}</div>
                  {items.map(v => (
                    <div key={v.key} className="grid grid-cols-[260px_1fr] gap-3 py-0.5">
                      <code className="text-violet-300">{v.key}</code>
                      <span className="text-white/65">{v.desc}</span>
                    </div>
                  ))}
                </div>
              )
            })}
          </div>
        </section>

        <section className="mt-10 mb-2">
          <div className="text-[10px] font-mono uppercase tracking-widest text-cyan-300/70 mb-2">DEPLOY CHECKLIST</div>
          <ul className="text-[12px] text-white/70 space-y-1.5 leading-relaxed">
            <li>1. Add domain to Cloudflare (nameserver swap) + DNS A record orange-cloud proxy ON.</li>
            <li>2. Set <code className="font-mono text-white/85">DATABASE_URL</code> to Supabase POOLER URL (port 6543, ?pgbouncer=true).</li>
            <li>3. Install Redis on VPS: <code className="font-mono text-white/85">apt install redis-server</code> + config maxmemory 512mb + maxmemory-policy allkeys-lru.</li>
            <li>4. PM2 multi-process: Next.js custom server + lua-aegis-bot + lua-aegis-user-bot. Log rotation.</li>
            <li>5. Verify Redis: hit any endpoint, then <code className="font-mono text-white/85">redis-cli KEYS &quot;nonce:*&quot;</code> shows live keys.</li>
            <li>6. Manual snapshot before any DB migration: <code className="font-mono text-white/85">npm run db:backup</code>.</li>
            <li>7. CRON_SECRET (32-byte hex) set in env AND in GH Actions secrets (for manual fallback runs).</li>
          </ul>
        </section>

      </div>
    </div>
  )
}