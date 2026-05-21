import type { Edge, Node }   from '@xyflow/react'
import type { BlockNodeData, NodeAccent, NodeIcon } from '../_shared/block-node'
import type { FlowEdgeData } from '../_shared/canvas'

// - 4 lanes horizontally: SHIPPED → IN PROGRESS → PLANNED → ASPIRATIONAL → GOAL. Each node = a       - \\
// - milestone with rough sizing. canonical text: docs/reward-system-architecture.md.                  - \\

const __mk = (id: string, x: number, y: number, label: string, icon: NodeIcon, accent: NodeAccent, sub?: string, detail?: string)
  : Node<BlockNodeData> => ({
  id, type: 'block', position: { x, y },
  data: { label, sub, detail, icon, accent } as BlockNodeData & Record<string, unknown>,
})

export const ROADMAP_NODES: Node<BlockNodeData>[] = [
  // !!! SHIPPED (emerald) — col 1, x=0 !!! \\
  __mk('s-hdr', 0, -90, 'SHIPPED', 'check', 'emerald', 'rounds 1-8 + 067','docs/reward-system-architecture.md'),
  __mk('s-1',  0, 0,    'Round 1 · slim writes',       'check', 'emerald', '058 reward_clicks_slim', 'drop redundant cols · ua_hash'),
  __mk('s-2',  0, 90,   'Round 2 · differential retention','check','emerald','060 — 2d/7d/30d',     'pg_cron purge by status'),
  __mk('s-3',  0, 180,  'Round 3 · pg_cron migration', 'check', 'emerald', '014/017/033/038/059',   '12 retention jobs in-DB'),
  __mk('s-4',  0, 270,  'Round 4 · column compress',   'check', 'emerald', '062/063 — restore',     'ua_hash 16ch instead of full UA'),
  __mk('s-5',  0, 360,  'Round 5 · Redis nonces',      'check', 'emerald', 'core/security/nonce_store','PG fallback ready'),
  __mk('s-6',  0, 450,  'Round 6 · Redis sessions',    'check', 'emerald', 'core/cache/session_cache','full row + TTL · 30s heartbeat'),
  __mk('s-7',  0, 540,  'Round 7 · Redis reward configs','check','emerald','core/cache/reward_cache','rewards · checkpoints · blacklist SET · cap counter'),
  __mk('s-8',  0, 630,  'Round 8 · script_by_id cache','check', 'emerald', '7 invalidation sites',  '1h TTL'),
  __mk('s-9',  0, 720,  'signal_log dedup',            'check', 'emerald', '066 — UNIQUE',          'click_token + checkpoint_id'),
  __mk('s-10', 0, 810,  'Composite indexes',           'check', 'emerald', '067 — (reward_id, *)',  'cap counter query path'),
  __mk('s-11', 0, 900,  '4 active providers',          'check', 'emerald', 'Linkvertise/Workink/Lootlabs/Demo'),
  __mk('s-12', 0, 990,  '8 server probes',             'check', 'emerald', 'core/security/userscript_defense.ts'),
  __mk('s-13', 0, 1080, 'Visual docs hub',             'check', 'emerald', 'this /development',     '7 React Flow diagrams'),

  // !!! IN-PROGRESS (sky) — col 1.5, x=400 !!! \\
  __mk('w-hdr', 400, -90, 'IN PROGRESS', 'bolt', 'sky', 'active dev', 'next 30 days'),
  __mk('w-1', 400, 0,   'Cloudflare cache rules deploy','bolt', 'sky',   'pages rules · purge hooks',  'static /scripts/v4/req/* + bypass /api/v9'),
  __mk('w-2', 400, 90,  'pre-gate probes wiring',      'bolt', 'sky',    'sv-blacklist · sv-rate · sv-asn','at /start before redirect'),
  __mk('w-3', 400, 180, 'docs/* deep-dive pages',      'bolt', 'sky',    'tuning UI · per-probe metrics','this hub gets more nodes'),

  // !!! PLANNED (violet) — col 2, x=800 !!! \\
  __mk('p-hdr', 800, -90, 'PLANNED', 'star', 'violet', 'this quarter',''),
  __mk('p-1', 800, 0,   '5 stub providers',            'star', 'violet', 'Shrtfly/Earn/Rinku/Lockr/BstShrt','adapter pattern proven'),
  __mk('p-2', 800, 90,  'Client-side anti-bypass SDK', 'star', 'violet', '10 cs-* probes · 0 shipped',  'bundled into loader template'),
  __mk('p-3', 800, 180, 'Per-probe tuning dashboard',  'star', 'violet', 'shadow→enforce flow',         'reward_signal_log analytics'),
  __mk('p-4', 800, 270, 'Multi-instance horizontal',   'star', 'violet', 'WS sticky sessions',          'Redis pub/sub for ws fanout'),

  // !!! ASPIRATIONAL (slate) — col 3, x=1200 !!! \\
  __mk('a-hdr', 1200, -90, 'ASPIRATIONAL', 'star', 'slate', '6mo+',''),
  __mk('a-1', 1200, 0,   'reward_clicks partitioning', 'star', 'slate', '@ 500K+/day',                 'DROP PARTITION instead of DELETE'),
  __mk('a-2', 1200, 90,  'Provider performance widget','star', 'slate', 'duration_s · completion rate'),
  __mk('a-3', 1200, 180, 'Real-time fraud dashboard',  'star', 'slate', 'vpn_score histogram · geo heatmap'),
  __mk('a-4', 1200, 270, 'users → reward_keys split',  'star', 'slate', 'schema cleanup',              'remove polymorph'),
  __mk('a-5', 1200, 360, 'Wallet payouts for owners',  'star', 'slate', 'monetization layer'),

  // !!! GOAL (yellow, big) — col 4, x=1620 !!! \\
  __mk('g',   1620, 90, 'GOAL · Luarmor feature parity','star','yellow','+ tighter cost economics',  '$36/mo at 100K visitors/day + 10K concurrent · single product'),
  __mk('g-cost', 1620, 270, 'Cost north-star',         'star', 'yellow', '<$0.0005 per ad redemption','vs Luarmor $0.001-0.002'),
  __mk('g-perf', 1620, 360, 'Perf north-star',         'star', 'yellow', '<50ms p50 auth_init',       'sub-ms Redis path'),
]

export const ROADMAP_EDGES: Edge<FlowEdgeData>[] = [
  // shipped Redis stack → in-progress + planned
  { id: 'r-1', source: 's-7',  target: 'w-2', data: { kind: 'branch-ok', label: 'enables pre-gate' } },
  { id: 'r-2', source: 's-12', target: 'p-2', data: { kind: 'branch-ok', label: 'server side done' } },
  { id: 'r-3', source: 's-11', target: 'p-1', data: { kind: 'response',  label: 'adapter pattern' } },
  { id: 'r-4', source: 's-9',  target: 'p-3', data: { kind: 'response',  label: 'aggregate row → UI' } },

  // in-progress → planned
  { id: 'r-5', source: 'w-1',  target: 'g-cost', data: { kind: 'terminal', label: 'free CF egress' } },
  { id: 'r-6', source: 'w-2',  target: 'p-3',    data: { kind: 'response',  label: 'fuller signals' } },

  // planned → aspirational
  { id: 'r-7', source: 'p-2',  target: 'a-3', data: { kind: 'response', label: 'client signals' } },
  { id: 'r-8', source: 'p-4',  target: 'a-1', data: { kind: 'response', label: 'scale demands part.' } },

  // shipped + planned → GOAL
  { id: 'r-9',  source: 's-13', target: 'g', data: { kind: 'terminal' } },
  { id: 'r-10', source: 'p-1',  target: 'g', data: { kind: 'terminal' } },
  { id: 'r-11', source: 'p-2',  target: 'g', data: { kind: 'terminal' } },
  { id: 'r-12', source: 'p-3',  target: 'g', data: { kind: 'terminal' } },
  { id: 'r-13', source: 'a-3',  target: 'g', data: { kind: 'terminal' } },

  // goal sub-metrics
  { id: 'r-14', source: 'g', target: 'g-cost', data: { kind: 'response', label: 'measured by' } },
  { id: 'r-15', source: 'g', target: 'g-perf', data: { kind: 'response', label: 'measured by' } },
]
