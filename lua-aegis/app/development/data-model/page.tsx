'use client'

import Link from 'next/link'
import { AltArrowLeft, Database, Refresh, TrashBinMinimalistic, Bolt } from '@solar-icons/react'
import { DevFlowCanvas } from '../_shared/canvas'
import { DATA_NODES, DATA_EDGES } from './flow-data'

// - DB schema visual: React Flow FK graph at top + detailed table cards below.                       - \\

type Domain    = 'reward' | 'exec' | 'auth' | 'audit' | 'config'
type Retention = string

interface TableDoc {
  name        : string
  domain      : Domain
  purpose     : string
  retention   : Retention                // - "30d differential" | "14d" | "permanent" | "TTL" | "CASCADE w/ X" - \\
  retention_by?: string                  // - pg_cron job name OR null - \\
  hot_paths   : string[]                 // - what hits this table - \\
  cached     ?: string                   // - Redis cache key pattern when present - \\
  notes      ?: string
}

const __TABLES: TableDoc[] = [
  // !!! REWARD DOMAIN !!! \\
  {
    name      : 'rewards',
    domain    : 'reward',
    purpose   : 'owner-defined reward configurations (slug, settings, providers, blacklists)',
    retention : 'permanent (owner-managed)',
    hot_paths : ['/bootstrap', '/start (config read)'],
    cached    : 'rwd:slug:<slug> + rwd:id:<id> (5min TTL)',
  },
  {
    name      : 'reward_checkpoints',
    domain    : 'reward',
    purpose   : 'ordered chain of ad checkpoints per reward (1:N from rewards)',
    retention : 'permanent (config)',
    hot_paths : ['/start, /step×N, /callback×N'],
    cached    : 'rwd:cp:<reward_id> (5min TTL, full chain)',
  },
  {
    name      : 'reward_provider_credentials',
    domain    : 'reward',
    purpose   : 'owner API tokens for ad providers (Linkvertise, Lootlabs, Work.ink)',
    retention : 'permanent',
    hot_paths : ['/callback (per checkpoint)'],
    cached    : 'rwd:cred:<id> (5min TTL)',
  },
  {
    name      : 'reward_clicks',
    domain    : 'reward',
    purpose   : 'per-visitor session execution state (1 row per /start)',
    retention : '2d (abandoned) / 7d (completed) / 30d (blocked)',
    retention_by: 'reward-clicks-purge (45 0 * * *)',
    hot_paths : ['/start INSERT, /step + /callback SELECTs, /finish UPDATE'],
    notes     : 'differential retention by status (round 4)',
  },
  {
    name      : 'reward_completions',
    domain    : 'reward',
    purpose   : 'per-checkpoint completion record (1-3 rows per click)',
    retention : 'CASCADE w/ reward_clicks',
    retention_by: '(auto via FK ON DELETE CASCADE)',
    hot_paths : ['/callback INSERT (idempotent on UNIQUE(click_id, checkpoint_id))'],
  },
  {
    name      : 'reward_signal_log',
    domain    : 'reward',
    purpose   : 'aggregate anti-bypass audit log — 1 row per (click_token, checkpoint_id) only when triggered',
    retention : '14d',
    retention_by: 'reward-signal-log-purge (30 0 * * *)',
    hot_paths : ['/callback INSERT (idempotent on UNIQUE(click_token, checkpoint_id) post-066)'],
  },
  {
    name      : 'reward_postbacks',
    domain    : 'reward',
    purpose   : 'async provider callbacks (Lootlabs primarily). idempotent via UNIQUE(provider, unique_id)',
    retention : '90d',
    retention_by: 'reward-postbacks-purge (50 0 * * *)',
    hot_paths : ['Lootlabs S2S webhook INSERT, /callback SELECT-by-unique_id'],
  },
  {
    name      : 'reward_blacklist',
    domain    : 'reward',
    purpose   : 'per-reward manual bans (visitor / IP / discord / ASN)',
    retention : 'expired-only purge (NULL expires_at = permanent)',
    retention_by: 'reward-blacklist-purge (55 0 * * *)',
    hot_paths : ['/start (3× per visitor: visitor/ip/discord)'],
    cached    : 'rwd:bl:<reward>:<kind> SET (60s TTL)',
  },
  {
    name      : 'reward_analytics_daily',
    domain    : 'reward',
    purpose   : 'nightly pre-aggregated stats (top countries, browsers, VPN, etc.)',
    retention : 'permanent (small)',
    retention_by: 'analytics-rollup (15 0 * * * pg_cron)',
    hot_paths : ['Dashboard reads only — no visitor-flow read'],
  },

  // !!! EXEC / WHITELIST DOMAIN !!! \\
  {
    name      : 'users',
    domain    : 'exec',
    purpose   : 'durable claimed-key registry — both whitelist keys AND reward-issued keys',
    retention : 'whitelist: permanent; reward (reward_id NOT NULL): 7d post key_expire',
    retention_by: 'reward-users-purge (5 1 * * *)',
    hot_paths : ['/auth_init (resolve_key), /finish (user_create_from_reward), /start (users_active_for_reward)'],
    cached    : 'rwd:active:<reward>:<id> array (60s TTL)',
  },
  {
    name      : 'unused_keys',
    domain    : 'exec',
    purpose   : 'unclaimed keys (lifecycle: bulk insert → first /auth_init promotes to `users`)',
    retention : 'naturally bounded (drained on claim)',
    hot_paths : ['/auth_init (resolve_key first-time path)'],
  },
  {
    name      : 'sessions',
    domain    : 'exec',
    purpose   : 'ephemeral session state for active script execution',
    retention : 'TTL — expires_at, purged via cron',
    retention_by: 'purge-expired-sessions (* * * * *)',
    hot_paths : ['/auth_init INSERT, /heartbeat refresh, WS upgrade'],
    cached    : 'sess:row:<session_id> (Round 6 — TTL-bound, atomic Redis EXPIRE refresh)',
    notes     : 'heaviest UPDATE table (heartbeat refresh ratio ~13:1). 95% offloaded to Redis post-Round 6.',
  },
  {
    name      : 'auth_nonces',
    domain    : 'exec',
    purpose   : 'replay protection (PG fallback when Redis down)',
    retention : 'TTL (60s-5min), purged via cron',
    retention_by: 'purge-expired-auth-nonces (* * * * *)',
    hot_paths : ['(largely dormant — Redis primary path)'],
    cached    : 'nonce:<scope>:<value> (Round 5 — primary backend)',
  },
  {
    name      : 'script_outbound_messages',
    domain    : 'exec',
    purpose   : 'queued WS messages for session-bound delivery (kicks, toasts)',
    retention : 'TTL (5 min expires_at)',
    retention_by: 'script-outbound-messages-purge (*/15 * * * *)',
    hot_paths : ['/heartbeat drain, /actions enqueue, WS pump'],
  },
  {
    name      : 'project_banned_hwids',
    domain    : 'exec',
    purpose   : 'per-project HWID bans (separate from reward_blacklist)',
    retention : 'expired-only purge (NULL ban_until = permanent)',
    retention_by: 'purge-expired-banned-hwids (* * * * *)',
    hot_paths : ['/auth_init banned_hwid_check'],
  },

  // !!! CONFIG / OWNER DOMAIN !!! \\
  {
    name      : 'accounts',
    domain    : 'config',
    purpose   : 'project owners + Discord OAuth profiles',
    retention : 'permanent',
    hot_paths : ['Dashboard auth, owner lookups'],
  },
  {
    name      : 'projects',
    domain    : 'config',
    purpose   : 'owner products (groups scripts + rewards)',
    retention : 'permanent',
    hot_paths : ['Dashboard, /auth_init (project metadata)'],
  },
  {
    name      : 'scripts',
    domain    : 'config',
    purpose   : 'per-project script definitions + R2 file paths + version',
    retention : 'permanent',
    hot_paths : ['Every /auth_init + /script_serve'],
    cached    : 'script:id:<uuid> (Round 8 — 1h TTL)',
  },
  {
    name      : 'bot_guild_configs',
    domain    : 'config',
    purpose   : 'per-Discord-guild settings (for lua-aegis-user-bot)',
    retention : 'permanent',
    hot_paths : ['Bot interaction handlers'],
  },
  {
    name      : 'bot_guild_panels',
    domain    : 'config',
    purpose   : 'whitelist panel message references (button states)',
    retention : 'permanent',
    hot_paths : ['Bot panel button interactions'],
  },
  {
    name      : 'invite_codes',
    domain    : 'config',
    purpose   : 'sign-up invite tokens',
    retention : 'permanent',
    hot_paths : ['Onboarding flow'],
  },
  {
    name      : 'developer_api_tokens',
    domain    : 'config',
    purpose   : 'per-owner API keys (Bearer auth for bot endpoints)',
    retention : 'permanent (manual rotation)',
    hot_paths : ['Bot API authentication'],
  },
  {
    name      : 'roblox_place_cache',
    domain    : 'config',
    purpose   : 'JIT cache of Roblox place metadata',
    retention : 'TTL-managed',
    hot_paths : ['Dashboard place display'],
  },

  // !!! AUDIT / ANALYTICS DOMAIN !!! \\
  {
    name      : 'activity',
    domain    : 'audit',
    purpose   : 'per-execution audit log (auth_init / auth_start / heartbeat events)',
    retention : '24h',
    retention_by: 'purge-old-activity (0 * * * *)',
    hot_paths : ['/auth_init INSERT, /auth_start INSERT, /script_serve INSERT'],
  },
  {
    name      : 'analytics',
    domain    : 'audit',
    purpose   : 'rolling per-day project counters (executions / users / hwid resets)',
    retention : '30d',
    retention_by: 'analytics rollup writes daily',
    hot_paths : ['Dashboard, atomic increment RPC on /auth flows'],
  },
  {
    name      : 'analytics_monthly',
    domain    : 'audit',
    purpose   : 'monthly rollup of analytics',
    retention : 'permanent',
    retention_by: 'rollup-analytics-monthly (0 3 * * *)',
    hot_paths : ['Dashboard month-over-month charts'],
  },
]

const __DOMAIN_META: Record<Domain, { label: string; color: string; cls: string }> = {
  reward : { label: 'REWARD',         color: 'fuchsia',  cls: 'bg-fuchsia-500/15 text-fuchsia-300 ring-fuchsia-400/30' },
  exec   : { label: 'EXEC/WHITELIST', color: 'emerald',  cls: 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/30' },
  config : { label: 'CONFIG',         color: 'violet',   cls: 'bg-violet-500/15 text-violet-300 ring-violet-400/30'    },
  audit  : { label: 'AUDIT/STATS',    color: 'sky',      cls: 'bg-sky-500/15 text-sky-300 ring-sky-400/30'             },
  auth   : { label: 'AUTH',           color: 'amber',    cls: 'bg-amber-500/15 text-amber-300 ring-amber-400/30'       },
}

function TableCard({ t }: { t: TableDoc }) {
  return (
    <div className="rounded-xl bg-linear-to-b from-[#161618] to-[#0e0e10] p-4 ring-1 ring-white/8">
      <div className="flex items-center gap-2 flex-wrap mb-2">
        <code className="text-[13px] font-mono text-white font-medium">{t.name}</code>
        <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded ring-1 ${__DOMAIN_META[t.domain].cls}`}>
          {__DOMAIN_META[t.domain].label}
        </span>
        {t.cached && (
          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded ring-1 bg-rose-500/15 text-rose-300 ring-rose-400/30 flex items-center gap-1">
            <Bolt size={9} weight="Bold" /> CACHED
          </span>
        )}
      </div>
      <p className="text-[12px] text-white/75 leading-relaxed">{t.purpose}</p>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
        <div>
          <div className="text-[9px] font-mono uppercase tracking-widest text-white/40 mb-1 flex items-center gap-1">
            <Refresh size={9} weight="Bold" /> retention
          </div>
          <div className="text-[11px] text-white/75 leading-relaxed">{t.retention}</div>
          {t.retention_by && (
            <div className="text-[10px] text-white/45 font-mono mt-0.5">{t.retention_by}</div>
          )}
        </div>
        <div>
          <div className="text-[9px] font-mono uppercase tracking-widest text-white/40 mb-1 flex items-center gap-1">
            <Database size={9} weight="Bold" /> hot paths
          </div>
          <div className="text-[11px] text-white/75 leading-relaxed">{t.hot_paths.join(' · ')}</div>
        </div>
      </div>

      {t.cached && (
        <div className="mt-3 text-[11px] font-mono text-rose-200/85 bg-rose-500/5 ring-1 ring-rose-500/15 rounded-md px-3 py-1.5">
          <span className="text-rose-300">cache:</span> {t.cached}
        </div>
      )}
      {t.notes && (
        <div className="mt-2 text-[11px] text-amber-200/85 italic">⚠ {t.notes}</div>
      )}
    </div>
  )
}

export default function DataModelPage() {

  const domains: Domain[] = ['reward', 'exec', 'config', 'audit']

  return (
    <div className="pt-8 pb-16 px-6 md:px-10 lg:px-14">
      <div className="max-w-5xl mx-auto">

        <Link href="/development" className="inline-flex items-center gap-1 text-[12px] text-white/55 hover:text-white/85 mb-6">
          <AltArrowLeft size={14} weight="Bold" /> dev hub
        </Link>

        <h1 className="text-3xl font-semibold tracking-tight text-white">Data Model</h1>
        <p className="text-[14px] text-white/65 mt-2 leading-relaxed">
          Every table in the lua-aegis Postgres database, grouped by domain. Retention
          policies + active pg_cron jobs are shown per table. Red <span className="font-mono text-rose-300">CACHED</span> badge
          = backed by Redis with PG fallback.
        </p>

        <div className="mt-8">
          <DevFlowCanvas nodes={DATA_NODES} edges={DATA_EDGES} height={780} />
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-4 text-[11px] text-white/60">
          <div className="flex items-center gap-1.5"><Bolt size={11} color="rgb(252 165 165)" weight="Bold" /> 8 hot reads cached via Redis</div>
          <div className="flex items-center gap-1.5"><TrashBinMinimalistic size={11} color="rgb(196 181 253)" weight="Bold" /> 12 pg_cron purge/janitor jobs</div>
        </div>

        {domains.map(d => {
          const tables = __TABLES.filter(t => t.domain === d)
          if (tables.length === 0) return null
          return (
            <section key={d} className="mt-10">
              <div className={`text-[10px] font-mono uppercase tracking-widest mb-2 ${
                d === 'reward'  ? 'text-fuchsia-300/70' :
                d === 'exec'    ? 'text-emerald-300/70' :
                d === 'config'  ? 'text-violet-300/70'  :
                                  'text-sky-300/70'
              }`}>
                {__DOMAIN_META[d].label} · {tables.length} table{tables.length === 1 ? '' : 's'}
              </div>
              <div className="space-y-3 mt-3">
                {tables.map(t => <TableCard key={t.name} t={t} />)}
              </div>
            </section>
          )
        })}

        <section className="mt-12">
          <div className="text-[10px] font-mono uppercase tracking-widest text-violet-300/70 mb-2">FK CASCADE NETWORK</div>
          <h2 className="text-xl font-semibold text-white mb-3">Delete propagation</h2>
          <pre className="text-[11px] font-mono text-white/75 bg-[#0a0a0c] ring-1 ring-white/8 rounded-xl p-4 overflow-x-auto leading-relaxed">{`
  accounts (owner)
    └──→ projects
          ├──→ scripts (NO CASCADE on script-only delete)
          │     ├──→ users          (script_id FK)
          │     ├──→ unused_keys    (script_id FK)
          │     └──→ activity       (script_id FK)
          ├──→ sessions             (project_id FK)
          ├──→ analytics            (project_id FK)
          └──→ rewards              (project_id FK)
                ├──→ reward_checkpoints           (CASCADE)
                ├──→ reward_clicks                (CASCADE)
                │     └──→ reward_completions     (CASCADE click_id FK)
                ├──→ reward_blacklist             (CASCADE)
                └──→ reward_signal_log            (CASCADE via reward_id; click_token loose ref)

  reward_postbacks → accounts (CASCADE owner_id; NOT to reward_clicks → orphan window)
`}</pre>
          <p className="text-[11px] text-white/55 mt-2 leading-relaxed">
            Note: reward_postbacks has a loose <code className="font-mono text-white/85">click_id</code> reference (text) to
            reward_clicks. After reward_clicks 30-day purge, postbacks orphan until their own
            90-day purge cron sweeps them.
          </p>
        </section>

        <section className="mt-12">
          <div className="text-[10px] font-mono uppercase tracking-widest text-violet-300/70 mb-2">SIZE PROJECTION</div>
          <h2 className="text-xl font-semibold text-white mb-3">@ 100K reward visitors/day + 10K concurrent whitelist</h2>
          <div className="rounded-xl bg-[#0a0a0c] ring-1 ring-white/8 p-4 font-mono text-[11px]">
            <div className="grid grid-cols-3 gap-3 text-white/60 mb-2 border-b border-white/10 pb-2">
              <div>table</div>
              <div>rows steady-state</div>
              <div>size</div>
            </div>
            <div className="grid grid-cols-3 gap-3 py-1 text-white/85">
              <div>reward_clicks</div><div>~780K (differential)</div><div>~275 MB</div>
            </div>
            <div className="grid grid-cols-3 gap-3 py-1 text-white/85">
              <div>reward_completions</div><div>~2M (CASCADE)</div><div>~240 MB</div>
            </div>
            <div className="grid grid-cols-3 gap-3 py-1 text-white/85">
              <div>reward_signal_log</div><div>~210K (aggregate)</div><div>~30 MB</div>
            </div>
            <div className="grid grid-cols-3 gap-3 py-1 text-white/85">
              <div>users (reward keys)</div><div>~640K (7d post-expire)</div><div>~190 MB</div>
            </div>
            <div className="grid grid-cols-3 gap-3 py-1 text-white/85">
              <div>users (whitelist)</div><div>~500K (cap)</div><div>~635 MB</div>
            </div>
            <div className="grid grid-cols-3 gap-3 py-1 text-white/85">
              <div>sessions + others</div><div>TTL-bounded</div><div>~200 MB</div>
            </div>
            <div className="grid grid-cols-3 gap-3 pt-2 border-t border-white/10 text-white font-medium">
              <div>TOTAL</div><div>—</div><div>~1.7 GB / 8 GB Pro</div>
            </div>
          </div>
        </section>

      </div>
    </div>
  )

}