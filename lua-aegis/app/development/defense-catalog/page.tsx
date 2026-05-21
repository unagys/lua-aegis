'use client'

import Link from 'next/link'
import { AltArrowLeft, ShieldCheck, ShieldWarning, Forbidden } from '@solar-icons/react'
import { DevFlowCanvas } from '../_shared/canvas'
import { DEFENSE_NODES, DEFENSE_EDGES } from './flow-data'

// - catalog of every anti-bypass probe — React Flow at top + detailed probe cards below.                - \\
// - server probes sourced from core/security/userscript_defense.ts. client probes are roadmap.           - \\

type ProbeMode    = 'hard' | 'soft'
type ProbeStatus  = 'active' | 'disabled' | 'planned'
type ProbeSide    = 'server' | 'client'

interface Probe {
  id           : string
  side         : ProbeSide
  mode         : ProbeMode
  status       : ProbeStatus
  fires_when   : string
  detects      : string
  evidence     : string
  score_contrib?: string
}

const __PROBES: Probe[] = [
  // !!! SERVER-SIDE (8) — all hooked at /ads/callback in core/security/userscript_defense.ts !!! \\
  {
    id      : 'sv-hmac',
    side    : 'server',
    mode    : 'hard',
    status  : 'active',
    fires_when: 'callback URL ?sig param missing or HMAC mismatch',
    detects : 'tampered callback URL — bypass tool generated finish_token without signing it',
    evidence: '{ got, expected, reason }',
  },
  {
    id      : 'sv-ip-binding',
    side    : 'server',
    mode    : 'hard',
    status  : 'active',
    fires_when: 'request IP hash ≠ stored ip_hash on the click row',
    detects : 'session-token theft to a different network',
    evidence: '{ got, expected }',
  },
  {
    id      : 'sv-vis-binding',
    side    : 'server',
    mode    : 'soft',
    status  : 'active',
    fires_when: 'when reward.fingerprinting enabled AND header-provided visitor_id ≠ stored value',
    detects : 'fingerprint mismatch — different browser session reusing the click_token',
    evidence: '{ fp_enabled, has_header, has_stored }',
    score_contrib: '0.5',
  },
  {
    id      : 'sv-session-window',
    side    : 'server',
    mode    : 'hard',
    status  : 'active',
    fires_when: 'elapsed since /start outside [4s, 30min]',
    detects : 'too-fast (bot) or too-slow (abandoned + replayed)',
    evidence: '{ elapsed_ms, min_ms, max_ms }',
  },
  {
    id      : 'sv-time-min',
    side    : 'server',
    mode    : 'soft',
    status  : 'active',
    fires_when: 'elapsed since /start < 2s',
    detects : 'instant callback → bypass tool fed our URL directly without watching the ad',
    evidence: '{ elapsed_ms, threshold_ms }',
    score_contrib: '0.3',
  },
  {
    id      : 'sv-replay',
    side    : 'server',
    mode    : 'hard',
    status  : 'active',
    fires_when: 'duplicate (click_id, checkpoint_id) already in reward_completions',
    detects : 'callback URL replayed — visitor refreshed or attacker re-submitted',
    evidence: '{ gate: "reward_completions UNIQUE" }',
  },
  {
    id      : 'sv-completion-idempotency',
    side    : 'server',
    mode    : 'hard',
    status  : 'active',
    fires_when: 'attempted double-write race detected (SQLSTATE 23505 caught + reported)',
    detects : 'concurrent /callback hits trying to over-count completions',
    evidence: '{ gate: "23505 unique_violation handled" }',
  },
  {
    id      : 'sv-header-consistency',
    side    : 'server',
    mode    : 'hard',
    status  : 'active',
    fires_when: 'ua_hash at /start ≠ sha256(UA|platform).slice(16) at /callback',
    detects : 'visitor opened callback in different browser / executor spoofing UA between requests',
    evidence: '{ matches, has_stored }',
  },

  // !!! CLIENT-SIDE (10) — roadmap, not yet shipped. tracked in learned/planned/06-anti-bypass.md !!! \\
  {
    id      : 'cl-canvas-tamper',
    side    : 'client',
    mode    : 'hard',
    status  : 'planned',
    fires_when: 'canvas drawing produces inconsistent output across redraws',
    detects : 'canvas fingerprint spoofing extensions',
    evidence: '(not implemented)',
  },
  {
    id      : 'cl-devtools-detect',
    side    : 'client',
    mode    : 'soft',
    status  : 'planned',
    fires_when: 'devtools open during reward flow',
    detects : 'manual reverse-engineering / curl impersonation',
    evidence: '(not implemented)',
    score_contrib: '0.4',
  },
  {
    id      : 'cl-headless-strict',
    side    : 'client',
    mode    : 'hard',
    status  : 'planned',
    fires_when: 'puppeteer / playwright / selenium webdriver signals detected',
    detects : 'fully-automated bots',
    evidence: '(not implemented)',
  },
  {
    id      : 'cl-mouse-entropy',
    side    : 'client',
    mode    : 'soft',
    status  : 'planned',
    fires_when: 'mouse movement entropy below human threshold',
    detects : 'simulated user input',
    evidence: '(not implemented)',
    score_contrib: '0.3',
  },
  {
    id      : 'cl-iframe-detect',
    side    : 'client',
    mode    : 'soft',
    status  : 'planned',
    fires_when: 'reward page rendered inside an iframe',
    detects : 'click-fraud frame busting',
    evidence: '(not implemented)',
    score_contrib: '0.2',
  },
  {
    id      : 'cl-tab-focus',
    side    : 'client',
    mode    : 'soft',
    status  : 'planned',
    fires_when: 'tab loses focus during the ad-watch window',
    detects : 'visitor not actually engaged',
    evidence: '(not implemented)',
    score_contrib: '0.1',
  },
  {
    id      : 'cl-perf-timing',
    side    : 'client',
    mode    : 'soft',
    status  : 'planned',
    fires_when: 'window.performance.timing markers inconsistent with claimed elapsed',
    detects : 'time-spoofing bypass tools',
    evidence: '(not implemented)',
    score_contrib: '0.3',
  },
  {
    id      : 'cl-storage-fingerprint',
    side    : 'client',
    mode    : 'soft',
    status  : 'planned',
    fires_when: 'localStorage fingerprint inconsistent across page loads of same visitor_id',
    detects : 'private-mode hopping',
    evidence: '(not implemented)',
    score_contrib: '0.3',
  },
  {
    id      : 'cl-touch-events',
    side    : 'client',
    mode    : 'soft',
    status  : 'planned',
    fires_when: 'mobile UA with no touch events recorded',
    detects : 'mobile-spoofed desktop bots',
    evidence: '(not implemented)',
    score_contrib: '0.2',
  },
  {
    id      : 'cl-webgl-vendor',
    side    : 'client',
    mode    : 'soft',
    status  : 'planned',
    fires_when: 'WebGL vendor/renderer combo on blocklist (known bot environments)',
    detects : 'specific known bot stacks',
    evidence: '(not implemented)',
    score_contrib: '0.4',
  },
]

const __STATUS_BADGE: Record<ProbeStatus, { label: string; cls: string; Icon: typeof ShieldCheck }> = {
  active   : { label: 'ACTIVE',   cls: 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/30', Icon: ShieldCheck   },
  disabled : { label: 'DISABLED', cls: 'bg-rose-500/15 text-rose-300 ring-rose-400/30',           Icon: Forbidden     },
  planned  : { label: 'PLANNED',  cls: 'bg-amber-500/15 text-amber-300 ring-amber-400/30',        Icon: ShieldWarning },
}

const __MODE_BADGE: Record<ProbeMode, string> = {
  hard: 'bg-rose-500/15 text-rose-300 ring-rose-400/30',
  soft: 'bg-amber-500/15 text-amber-300 ring-amber-400/30',
}

function ProbeRow({ p }: { p: Probe }) {
  const Badge = __STATUS_BADGE[p.status]
  return (
    <div className="rounded-xl bg-linear-to-b from-[#161618] to-[#0e0e10] p-4 ring-1 ring-white/8">
      <div className="flex items-center gap-2 flex-wrap mb-2">
        <code className="text-[13px] font-mono text-white font-medium">{p.id}</code>
        <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded ring-1 ${__STATUS_BADGE[p.status].cls} flex items-center gap-1`}>
          <Badge.Icon size={10} weight="Bold" />
          {__STATUS_BADGE[p.status].label}
        </span>
        <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded ring-1 ${__MODE_BADGE[p.mode]}`}>{p.mode}</span>
        <span className="text-[9px] font-mono px-1.5 py-0.5 rounded ring-1 bg-slate-500/15 text-slate-300 ring-slate-400/30">{p.side}</span>
        {p.score_contrib && (
          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded ring-1 bg-violet-500/15 text-violet-300 ring-violet-400/30">
            score +{p.score_contrib}
          </span>
        )}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-2">
        <div>
          <div className="text-[9px] font-mono uppercase tracking-widest text-white/40 mb-1">fires when</div>
          <div className="text-[12px] text-white/80 leading-relaxed">{p.fires_when}</div>
        </div>
        <div>
          <div className="text-[9px] font-mono uppercase tracking-widest text-white/40 mb-1">detects</div>
          <div className="text-[12px] text-white/80 leading-relaxed">{p.detects}</div>
        </div>
        <div>
          <div className="text-[9px] font-mono uppercase tracking-widest text-white/40 mb-1">evidence</div>
          <code className="text-[11px] font-mono text-white/65 leading-relaxed">{p.evidence}</code>
        </div>
      </div>
    </div>
  )
}

export default function DefenseCatalogPage() {

  const server_probes = __PROBES.filter(p => p.side === 'server')
  const client_probes = __PROBES.filter(p => p.side === 'client')

  return (
    <div className="pt-8 pb-16 px-6 md:px-10 lg:px-14">
      <div className="max-w-5xl mx-auto">

        <Link href="/development" className="inline-flex items-center gap-1 text-[12px] text-white/55 hover:text-white/85 mb-6">
          <AltArrowLeft size={14} weight="Bold" /> dev hub
        </Link>

        <h1 className="text-3xl font-semibold tracking-tight text-white">Anti-Bypass Defense Catalog</h1>
        <p className="text-[14px] text-white/65 mt-2 leading-relaxed">
          Every probe lua-aegis evaluates against a reward visitor. <strong className="text-rose-300">hard</strong> probes
          trigger an immediate block; <strong className="text-amber-300">soft</strong> probes contribute to a per-click
          aggregate score (block when total ≥ 0.85). Probe outcomes log to{' '}
          <code className="font-mono text-white/85">reward_signal_log</code> only when something triggers.
        </p>

        <div className="mt-8">
          <DevFlowCanvas nodes={DEFENSE_NODES} edges={DEFENSE_EDGES} height={780} />
        </div>

        <div className="mt-6 flex items-center gap-4 text-[12px] text-white/70">
          <div className="flex items-center gap-2">
            <ShieldCheck size={14} color="rgb(110 231 183)" weight="Bold" />
            <span>{server_probes.filter(p => p.status === 'active').length} server-side active</span>
          </div>
          <div className="flex items-center gap-2">
            <Forbidden size={14} color="rgb(252 165 165)" weight="Bold" />
            <span>{__PROBES.filter(p => p.status === 'disabled').length} disabled</span>
          </div>
          <div className="flex items-center gap-2">
            <ShieldWarning size={14} color="rgb(252 211 77)" weight="Bold" />
            <span>{client_probes.length} client-side planned</span>
          </div>
        </div>

        <section className="mt-10">
          <div className="text-[10px] font-mono uppercase tracking-widest text-emerald-300/70 mb-2">SERVER PROBES</div>
          <h2 className="text-xl font-semibold text-white mb-1">/ads/callback gate</h2>
          <p className="text-[12px] text-white/55 mb-6">
            Implemented at <code className="font-mono text-white/85">core/security/userscript_defense.ts</code>.
            Evaluated in parallel; failure of any hard probe is immediate. Soft probes feed{' '}
            <code className="font-mono text-white/85">total_score</code>.
          </p>
          <div className="space-y-3">
            {server_probes.map(p => <ProbeRow key={p.id} p={p} />)}
          </div>
        </section>

        <section className="mt-12">
          <div className="text-[10px] font-mono uppercase tracking-widest text-amber-300/70 mb-2">CLIENT PROBES · ROADMAP</div>
          <h2 className="text-xl font-semibold text-white mb-1">v1.2 client SDK</h2>
          <p className="text-[12px] text-white/55 mb-6">
            Designed in <code className="font-mono text-white/85">learned/planned/06-anti-bypass.md</code>.
            Will bundle into the loader served at /scripts/v4/req/. Defense-in-depth: even if
            attacker patches server probes, client probes report independently.
          </p>
          <div className="space-y-3">
            {client_probes.map(p => <ProbeRow key={p.id} p={p} />)}
          </div>
        </section>

        <section className="mt-12">
          <div className="text-[10px] font-mono uppercase tracking-widest text-violet-300/70 mb-2">TUNING NOTES</div>
          <ul className="text-[13px] text-white/70 space-y-2 leading-relaxed">
            <li>· <strong className="text-white">Shadow mode</strong> (default per-reward): probes run + log but block decision returns <code className="font-mono text-white/85">pass</code>. Owner reviews false-positive rate for ~14 days then flips to <code className="font-mono text-white/85">enforce</code>.</li>
            <li>· <strong className="text-white">Soft-block threshold</strong>: 0.85 (sum of triggered soft probes' score_contrib). Configurable via <code className="font-mono text-white/85">__soft_block_threshold</code> constant.</li>
            <li>· <strong className="text-white">Verbose logging</strong>: set <code className="font-mono text-white/85">SIGNAL_LOG_VERBOSE=1</code> env to dump every probe's evidence to <code className="font-mono text-white/85">console.log</code> (PM2 / journalctl) for offline tuning. Does NOT inflate DB.</li>
            <li>· <strong className="text-white">Forensic queries</strong>: <code className="font-mono text-white/85">SELECT count(*) FILTER (WHERE 'sv-time-min' = ANY(triggered_probes)) FROM reward_signal_log;</code> to get per-probe trigger rate.</li>
          </ul>
        </section>

      </div>
    </div>
  )

}