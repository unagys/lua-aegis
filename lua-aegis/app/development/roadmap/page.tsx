'use client'

import Link from 'next/link'
import { AltArrowLeft, CheckCircle, ClockCircle, Star, ShieldWarning } from '@solar-icons/react'
import { DevFlowCanvas } from '../_shared/canvas'
import { ROADMAP_NODES, ROADMAP_EDGES } from './flow-data'

// - Roadmap: shipped vs planned vs aspirational. The "goal" page of the docs hub.                  - \\

type Status = 'shipped' | 'in-progress' | 'planned' | 'aspirational'

interface Milestone {
  title       : string
  status      : Status
  scope       : string
  done_in     ?: string
  rationale   : string
  blockers    ?: string
}

const __MILESTONES: Milestone[] = [
  // SHIPPED — Rounds 1-8 of cost reduction + cache + dedup
  {
    title    : 'Reward subsystem cost reduction',
    status   : 'shipped',
    scope    : 'Rounds 1-5: slim fingerprint, differential retention 2d/7d/30d, signal_log aggregate per-callback, drop unused indexes, slim reward users (300 B/row), 7-day post-expiry purge for reward keys.',
    done_in  : 'migrations 058-064',
    rationale: 'Reward DB went from "would explode at 100K visitors/day" to bounded ~600 MB steady-state. Differential retention matches data value: blocked rows live longest (audit), abandoned die fast (low value).',
  },
  {
    title    : 'Redis cache stack (full)',
    status   : 'shipped',
    scope    : 'Rounds 5-8: auth nonces, sessions row+TTL, reward config/checkpoints/blacklist/credentials, script_by_id, users_active cap counter. All with PG fallback.',
    done_in  : 'core/cache/*.ts + ioredis client',
    rationale: 'Hot reads at 95-99% Redis hit rate. Egress at 100K visitors + 10K concurrent dropped from ~600 GB/month to ~90 GB/month. Defers compute upgrade by ~5-10× scale.',
  },
  {
    title    : 'pg_cron migration (all retention)',
    status   : 'shipped',
    scope    : '12 cron jobs run inside Postgres: reward-janitor, reward-clicks-purge, reward-signal-log-purge, reward-postbacks-purge, reward-blacklist-purge, reward-users-purge, analytics-rollup, monthly-rollup, sessions-purge, nonces-purge, banned-hwids-purge, activity-purge, outbound-messages-purge.',
    done_in  : 'migrations 059-067',
    rationale: 'Removed external cron dependencies (Vercel cron, GH Actions for purge paths). DB self-maintains. HTTP endpoints remain as manual-trigger fallback.',
  },
  {
    title    : 'signal_log dedup',
    status   : 'shipped',
    scope    : 'UNIQUE(click_token, checkpoint_id) partial index. DAL swallows 23505. /callback refreshes + provider webhook retries now idempotent.',
    done_in  : 'migration 066',
    rationale: 'Previously every retry inflated row count for the same callback evaluation. Now 1 row per real evaluation.',
  },
  {
    title    : 'Composite indexes for cap counter',
    status   : 'shipped',
    scope    : '(users.reward_id, discord_id) + (reward_clicks.reward_id, visitor_id) partial indexes.',
    done_in  : 'migration 067',
    rationale: 'Direct B-tree seeks for users_active_for_reward queries. ~10× faster at scale than single-column index + filter.',
  },
  {
    title    : '4 active ad providers + Demo',
    status   : 'shipped',
    scope    : 'Linkvertise (redirect+hash), Work.ink (redirect+token), Lootlabs (redirect+S2S postback), Demo (dev-only direct redirect). Stub providers hidden from dropdown.',
    done_in  : 'core/integrations/rewards/*',
    rationale: 'Most common providers covered. Stubs (Shrtfly, ShrinkEarn, Rinku, Lockr, BstShrt) hidden until per-provider API research lands.',
  },
  {
    title    : '8 server-side anti-bypass probes',
    status   : 'shipped',
    scope    : 'sv-hmac, sv-ip-binding, sv-vis-binding, sv-session-window, sv-time-min, sv-replay, sv-completion-idempotency, sv-header-consistency (post-063 restored via ua_hash).',
    done_in  : 'core/security/userscript_defense.ts',
    rationale: 'Server-side defense layer is comprehensive. Shadow → enforce per-reward owner-tunable.',
  },

  // IN-PROGRESS — nothing currently active
  // PLANNED — next-up
  {
    title    : 'Whitelist + Bot flow diagrams (React Flow)',
    status   : 'planned',
    scope    : 'Replicate /development/rewards-flow pattern for the v9 script execution path AND for Discord bot interaction flows (admin + customer-facing).',
    rationale: 'Documentation completeness. The text-heavy pages (this hub) cover concepts; visual diagrams help dev onboarding.',
  },
  {
    title    : 'Implement 5 stub providers',
    status   : 'planned',
    scope    : 'Shrtfly, ShrinkEarn, Rinku.pro, Lockr.so, BstShrt — currently in dropdown but verify_completion returns false.',
    rationale: 'Owner choice. More providers = more revenue paths. Each requires per-provider API research + integration testing.',
    blockers : 'Need API tokens + sandbox accounts per provider for testing.',
  },
  {
    title    : 'Client-side anti-bypass SDK (10 probes)',
    status   : 'planned',
    scope    : '10 client-side defenses bundled into the loader: canvas tamper, devtools detect, headless strict, mouse entropy, iframe detect, tab focus, perf timing, storage fingerprint, touch events, webgl vendor.',
    rationale: 'Defense-in-depth. If attacker patches server probes, client probes report independently. Closes the biggest gap vs Luarmor.',
    blockers : 'Architectural: needs a bundled JS file in the loader served via /scripts/v4/req/.',
  },
  {
    title    : 'Reward partitioning by month',
    status   : 'aspirational',
    scope    : 'PARTITION reward_clicks BY RANGE(started_at). Monthly partitions. DROP PARTITION beats DELETE on VACUUM I/O.',
    rationale: 'Only justified at ~500K+ visitors/day sustained. Current retention crons handle bounded growth at lower tiers.',
    blockers : 'Premature until traffic warrants. Migration is transactional swap + dynamic partition creation cron.',
  },
  {
    title    : 'Cloudflare deployment',
    status   : 'planned',
    scope    : 'Add domain to CF, orange-cloud proxy ON, validate cache-headers for /scripts/v4/req/luaegisinit.luau + ui.message.luau (already prepared in middleware).',
    rationale: 'Single biggest egress reducer at 50K+ concurrent. Headers already set; just need DNS + ENV update.',
  },

  // ASPIRATIONAL
  {
    title    : 'Per-probe analytics dashboard',
    status   : 'aspirational',
    scope    : 'Owner dashboard widget showing trigger rate per anti-bypass probe over time. Helps owners decide which probes are too aggressive (false positives).',
    rationale: 'Self-service tuning UX vs requiring engineering input to read signal_log SQL.',
  },
  {
    title    : 'Provider performance widget',
    status   : 'aspirational',
    scope    : 'Per-provider completion rate, fraud rate, avg duration_s. Uses reward_completions.provider_hash + duration_s.',
    rationale: 'Owners pick providers based on revenue vs friction.',
  },
  {
    title    : 'Real-time fraud rate widget',
    status   : 'aspirational',
    scope    : 'Live histogram of reward_clicks.vpn_score + geographic heatmap from country_code.',
    rationale: 'Surface fraud abuse patterns proactively.',
  },
  {
    title    : 'Reward keys → reward_keys table split',
    status   : 'aspirational',
    scope    : 'Polymorphic users table → separate reward_keys table. Cleaner schema (whitelist keys + reward keys have different lifecycles).',
    rationale: 'Removes "WHERE reward_id IS NULL" filter pattern. Currently deferred per owner direction (keep users intact).',
    blockers : 'User explicitly said "users jangan diutak atik dulu". Defer until that constraint lifts.',
  },
  {
    title    : 'Multi-instance / horizontal scaling',
    status   : 'aspirational',
    scope    : 'Multiple Next.js processes behind load balancer. Requires moving in-memory rate limiter to Redis (foundation already in place).',
    rationale: 'Beyond ~50K concurrent script users on single VPS.',
    blockers : 'Premature at current scale.',
  },
]

const __STATUS_META: Record<Status, { label: string; cls: string; Icon: typeof CheckCircle }> = {
  'shipped'      : { label: 'SHIPPED',     cls: 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/30', Icon: CheckCircle  },
  'in-progress'  : { label: 'IN PROGRESS', cls: 'bg-amber-500/15 text-amber-300 ring-amber-400/30',        Icon: ClockCircle  },
  'planned'      : { label: 'PLANNED',     cls: 'bg-violet-500/15 text-violet-300 ring-violet-400/30',     Icon: Star         },
  'aspirational' : { label: 'ASPIRATIONAL',cls: 'bg-slate-500/15 text-slate-300 ring-slate-400/30',        Icon: ShieldWarning},
}

function MilestoneCard({ m }: { m: Milestone }) {
  const meta = __STATUS_META[m.status]
  return (
    <div className="rounded-xl bg-linear-to-b from-[#161618] to-[#0e0e10] p-4 ring-1 ring-white/8">
      <div className="flex items-start gap-3">
        <div className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${meta.cls} ring-1 mt-0.5`}>
          <meta.Icon size={14} weight="Bold" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <h3 className="text-[14px] font-medium text-white">{m.title}</h3>
            <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded ring-1 ${meta.cls}`}>{meta.label}</span>
            {m.done_in && (
              <span className="text-[9px] font-mono text-white/45">{m.done_in}</span>
            )}
          </div>
          <p className="text-[12px] text-white/75 leading-relaxed">{m.scope}</p>
          <p className="text-[11px] text-white/55 italic mt-2 leading-relaxed">
            <span className="text-white/45 not-italic">why · </span>{m.rationale}
          </p>
          {m.blockers && (
            <p className="text-[11px] text-amber-200/75 mt-1.5 leading-relaxed">
              <span className="text-amber-300/90">blockers · </span>{m.blockers}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

export default function RoadmapPage() {
  const buckets: Status[] = ['shipped', 'in-progress', 'planned', 'aspirational']

  return (
    <div className="pt-8 pb-16 px-6 md:px-10 lg:px-14">
      <div className="max-w-4xl mx-auto">

        <Link href="/development" className="inline-flex items-center gap-1 text-[12px] text-white/55 hover:text-white/85 mb-6">
          <AltArrowLeft size={14} weight="Bold" /> dev hub
        </Link>

        <h1 className="text-3xl font-semibold tracking-tight text-white">Goal &amp; Roadmap</h1>
        <p className="text-[14px] text-white/65 mt-2 leading-relaxed">
          Where lua-aegis is going and what's already there. The goal: full feature
          parity with Luarmor on the script-protection side, defensible price-per-script
          economics, and bounded-storage architecture so growth doesn't introduce
          panic-refactors.
        </p>

        <div className="mt-8">
          <DevFlowCanvas nodes={ROADMAP_NODES} edges={ROADMAP_EDGES} height={780} />
        </div>

        <div className="mt-6 grid grid-cols-2 md:grid-cols-4 gap-3">
          {buckets.map(b => {
            const n = __MILESTONES.filter(m => m.status === b).length
            const meta = __STATUS_META[b]
            return (
              <div key={b} className={`rounded-xl p-3 ring-1 ${meta.cls} text-center`}>
                <div className="text-2xl font-semibold">{n}</div>
                <div className="text-[10px] font-mono uppercase tracking-widest opacity-70 mt-1">{meta.label}</div>
              </div>
            )
          })}
        </div>

        {buckets.map(b => {
          const items = __MILESTONES.filter(m => m.status === b)
          if (items.length === 0) return null
          const meta = __STATUS_META[b]
          return (
            <section key={b} className="mt-10">
              <div className="flex items-center gap-2 mb-4">
                <meta.Icon size={16} color={
                  b === 'shipped'     ? 'rgb(110 231 183)' :
                  b === 'in-progress' ? 'rgb(252 211 77)'  :
                  b === 'planned'     ? 'rgb(196 181 253)' :
                                        'rgb(203 213 225)'
                } weight="Bold" />
                <h2 className="text-xl font-semibold text-white">{meta.label}</h2>
                <span className="text-[11px] text-white/45 font-mono">{items.length} item{items.length === 1 ? '' : 's'}</span>
              </div>
              <div className="space-y-3">
                {items.map(m => <MilestoneCard key={m.title} m={m} />)}
              </div>
            </section>
          )
        })}

        <section className="mt-12 rounded-xl bg-linear-to-b from-violet-500/8 to-violet-500/2 p-5 ring-1 ring-violet-400/20">
          <div className="text-[10px] font-mono uppercase tracking-widest text-violet-300/90 mb-2">THE BIG PICTURE</div>
          <h2 className="text-xl font-semibold text-white mb-3">North star</h2>
          <p className="text-[13px] text-white/80 leading-relaxed">
            lua-aegis runs the full script-monetization stack for Roblox developers:
            owner uploads a script → bot system whitelists customers → script auth
            flow protects against bypass → reward system monetizes free-tier users by
            requiring ad-watch before key issuance. Customer experience is the same
            polish Luarmor offers; cost economics are tighter because every byte
            is bounded by retention + offloaded via Redis. Annual cost at 100K reward
            visitors/day + 10K concurrent script execution stays under{' '}
            <strong className="text-white">$432/year</strong> (Hostinger KVM2 + Supabase Pro flat).
          </p>
          <p className="text-[12px] text-white/60 leading-relaxed mt-3">
            Once the 5 stub providers + client-side anti-bypass SDK land, lua-aegis
            reaches feature-parity with Luarmor on the script-protection axis. Past
            that point, growth is product (dashboards, analytics widgets, owner
            tooling) rather than infra (already proven to scale via Rounds 1-8 work).
          </p>
        </section>

      </div>
    </div>
  )
}