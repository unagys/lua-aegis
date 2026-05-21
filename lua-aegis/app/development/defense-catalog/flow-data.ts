import type { Edge, Node }   from '@xyflow/react'
import type { BlockNodeData, NodeAccent, NodeIcon } from '../_shared/block-node'
import type { FlowEdgeData } from '../_shared/canvas'

// - PRE-GATE probes run at /start (3 probes). CALLBACK probes run at /ads/callback (8 server +       - \\
// - 3 provider-API verify). Verdict aggregator → blocked or pass → signal_log aggregate row.         - \\
// - Client-side probes (cs-* prefix, 10 planned) marked slate (roadmap, 0 shipped).                   - \\

const __mk = (id: string, x: number, y: number, label: string, icon: NodeIcon, accent: NodeAccent, sub?: string, detail?: string)
  : Node<BlockNodeData> => ({
  id, type: 'block', position: { x, y },
  data: { label, sub, detail, icon, accent } as BlockNodeData & Record<string, unknown>,
})

export const DEFENSE_NODES: Node<BlockNodeData>[] = [
  // !!! ENTRY POINTS (left lane, x=0) !!! \\
  __mk('start',     0, 80,  '/r/.../start',       'routing','violet', 'visitor begins', 'pre-gate probes fire'),
  __mk('callback',  0, 400, '/ads/callback',      'routing','violet', 'provider postback', 'main verdict gate'),

  // !!! PRE-GATE PROBES at /start (column 1.5, x=320, top cluster) !!! \\
  __mk('pg-blacklist',  320, -40, 'sv-blacklist',     'shield','rose',  'hard', 'reward_blacklist SET hit'),
  __mk('pg-ratelimit',  320, 40,  'sv-rate-limit',    'shield','rose',  'hard', 'visitor_id/IP velocity'),
  __mk('pg-asn',        320, 120, 'sv-asn-reputation','shield','amber', 'soft 0.4', 'VPN/proxy ASN list'),

  // !!! SERVER PROBES at /ads/callback (column 1, x=320, bottom cluster) !!! \\
  __mk('sv-hmac',                   320, 280, 'sv-hmac',                'shield', 'rose',    'hard',     'callback URL signature'),
  __mk('sv-ip-binding',             320, 350, 'sv-ip-binding',          'shield', 'rose',    'hard',     'IP hash matches /start'),
  __mk('sv-vis-binding',            320, 420, 'sv-vis-binding',         'shield', 'amber',   'soft 0.5', 'visitor_id continuity'),
  __mk('sv-session-window',         320, 490, 'sv-session-window',      'shield', 'rose',    'hard',     '[4s, 30min] elapsed'),
  __mk('sv-time-min',               320, 560, 'sv-time-min',            'shield', 'amber',   'soft 0.3', '>= 2s on provider'),
  __mk('sv-replay',                 320, 630, 'sv-replay',              'shield', 'rose',    'hard',     'reward_completions UNIQUE'),
  __mk('sv-completion-idempotency', 320, 700, 'sv-completion-idempotency','shield','rose',   'hard',     '23505 unique_violation swallowed'),
  __mk('sv-header-consistency',     320, 770, 'sv-header-consistency',  'shield', 'rose',    'hard',     'ua_hash compare to /start'),

  // !!! PROVIDER-LEVEL VERIFY (column 1, x=320, very bottom) !!! \\
  __mk('pv-linkvertise', 320, 870, 'pv-linkvertise-api',   'shield','amber','soft 0.6', 'token + Hash validation'),
  __mk('pv-workink',     320, 940, 'pv-workink-callback',  'shield','amber','soft 0.6', 'HMAC + completion API ping'),
  __mk('pv-lootlabs',    320, 1010,'pv-lootlabs-verify',   'shield','amber','soft 0.6', 'auth_user_id verify'),

  // !!! VERDICT AGGREGATOR (center) !!! \\
  __mk('verdict',   720, 400, 'verdict aggregator', 'cpu', 'violet', 'hard OR score>=0.85', 'evaluate_signals()'),

  // !!! OUTCOMES (right column, x=1080) !!! \\
  __mk('block',     1080, 280, 'BLOCKED', 'block', 'rose',    '403 to visitor', 'no completion row'),
  __mk('pass',      1080, 400, 'PASS',    'check', 'emerald', 'continue to /finish', 'completion + key issuance'),
  __mk('signal-log',1080, 540, 'reward_signal_log', 'db', 'fuchsia', 'aggregate row · 14d retention', 'UNIQUE(click_token, checkpoint_id)'),

  // !!! CLIENT-SIDE PROBES — roadmap (column 4, x=1440) !!! \\
  __mk('cs-header',     1440, -40, 'cs-anti-bypass-SDK header', 'box',     'slate', '10 probes · 0 shipped', 'planned · bundled into loader'),
  __mk('cs-canvas',     1440, 60,  'cs-canvas-fp',         'magnifier','slate', 'planned · hard',     'fingerprint stability'),
  __mk('cs-devtools',   1440, 140, 'cs-devtools-detect',   'magnifier','slate', 'planned · soft',     'debugger trap'),
  __mk('cs-headless',   1440, 220, 'cs-headless-strict',   'magnifier','slate', 'planned · hard',     'navigator.webdriver'),
  __mk('cs-mouse',      1440, 300, 'cs-mouse-entropy',     'magnifier','slate', 'planned · soft',     'pointer movement'),
  __mk('cs-iframe',     1440, 380, 'cs-iframe-detect',     'magnifier','slate', 'planned · soft',     'window.top check'),
  __mk('cs-focus',      1440, 460, 'cs-tab-focus',         'magnifier','slate', 'planned · soft',     'visibilitychange'),
  __mk('cs-perf',       1440, 540, 'cs-perf-timing',       'magnifier','slate', 'planned · soft',     'navigation + render'),
  __mk('cs-storage',    1440, 620, 'cs-storage-fingerprint','magnifier','slate','planned · soft',     'localStorage quota'),
  __mk('cs-touch',      1440, 700, 'cs-touch-events',      'magnifier','slate', 'planned · soft',     'maxTouchPoints'),
  __mk('cs-ua',         1440, 780, 'cs-ua-platform',       'magnifier','slate', 'planned · soft',     'sec-ch-ua + platform'),
]

export const DEFENSE_EDGES: Edge<FlowEdgeData>[] = [
  // pre-gate probes from /start
  { id: 'd-pg-1', source: 'start', target: 'pg-blacklist', data: { kind: 'request' } },
  { id: 'd-pg-2', source: 'start', target: 'pg-ratelimit', data: { kind: 'request' } },
  { id: 'd-pg-3', source: 'start', target: 'pg-asn',      data: { kind: 'request' } },
  { id: 'd-pg-4', source: 'pg-blacklist', target: 'verdict', data: { kind: 'response' } },
  { id: 'd-pg-5', source: 'pg-ratelimit', target: 'verdict', data: { kind: 'response' } },
  { id: 'd-pg-6', source: 'pg-asn',       target: 'verdict', data: { kind: 'response' } },

  // server probes from /ads/callback
  ...['sv-hmac','sv-ip-binding','sv-vis-binding','sv-session-window','sv-time-min','sv-replay','sv-completion-idempotency','sv-header-consistency']
    .map((id, i) => ({ id: `d-cb-${i}`, source: 'callback', target: id, data: { kind: 'request' as const } })),
  ...['sv-hmac','sv-ip-binding','sv-vis-binding','sv-session-window','sv-time-min','sv-replay','sv-completion-idempotency','sv-header-consistency']
    .map((id, i) => ({ id: `d-vd-${i}`, source: id, target: 'verdict', data: { kind: 'response' as const } })),

  // provider verify
  { id: 'd-pv-1', source: 'callback', target: 'pv-linkvertise', data: { kind: 'external' } },
  { id: 'd-pv-2', source: 'callback', target: 'pv-workink',     data: { kind: 'external' } },
  { id: 'd-pv-3', source: 'callback', target: 'pv-lootlabs',    data: { kind: 'external' } },
  { id: 'd-pv-4', source: 'pv-linkvertise', target: 'verdict',  data: { kind: 'external-resp' } },
  { id: 'd-pv-5', source: 'pv-workink',     target: 'verdict',  data: { kind: 'external-resp' } },
  { id: 'd-pv-6', source: 'pv-lootlabs',    target: 'verdict',  data: { kind: 'external-resp' } },

  // outcomes
  { id: 'd-bl', source: 'verdict', target: 'block',     data: { kind: 'branch-fail', label: 'verdict.block' } },
  { id: 'd-pa', source: 'verdict', target: 'pass',      data: { kind: 'branch-ok',   label: 'verdict.pass' } },
  { id: 'd-sl', source: 'verdict', target: 'signal-log',data: { kind: 'db-write',    label: 'aggregate (only if triggered)' } },
]
