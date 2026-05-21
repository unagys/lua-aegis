import type { Edge, Node }   from '@xyflow/react'
import type { BlockNodeData, NodeAccent, NodeIcon } from '../_shared/block-node'
import type { FlowEdgeData } from '../_shared/canvas'

// - production topology. external clients → Cloudflare → Hostinger VPS → Supabase + R2 + Discord    - \\
// - cron jobs run inside Supabase via pg_cron (16 unique jobs across 11 migrations).                 - \\

const __mk = (id: string, x: number, y: number, label: string, icon: NodeIcon, accent: NodeAccent, sub?: string, detail?: string)
  : Node<BlockNodeData> => ({
  id, type: 'block', position: { x, y },
  data: { label, sub, detail, icon, accent } as BlockNodeData & Record<string, unknown>,
})

export const DEPLOY_NODES: Node<BlockNodeData>[] = [
  // !!! Clients (lane 0, x=0) !!! \\
  __mk('clients',     0,   240, 'Clients',           'user',   'sky',     'browser · roblox · discord', 'internet at large'),

  // !!! CF edge (lane 1, x=300) !!! \\
  __mk('cf-dns',      300, 80,  'CF DNS',            'globe',  'sky',     'proxy ON',           'orange cloud · DDoS shield'),
  __mk('cf-cdn',      300, 200, 'CF CDN',            'globe',  'sky',     'cache rules',        '/scripts/v4/req/*.luau · long TTL'),
  __mk('cf-bypass',   300, 320, 'CF /api/v9 bypass', 'shield', 'amber',   'cache: bypass',      'auth dynamic — must hit origin'),
  __mk('cf-turn',     300, 440, 'CF Turnstile',      'shield', 'cyan',    'CAPTCHA widget',     'gates /r/<slug> entry'),

  // !!! Hostinger VPS (lane 2, x=600) — center !!! \\
  __mk('vps',         600, -20, 'Hostinger VPS (KVM2)','server','rose',   'host shell',         '~$10/mo · PM2 process mgmt'),
  __mk('nextjs',      600, 100, 'Next.js + WS',      'server', 'violet',  'server.ts',          'custom-server bundles WS on same port'),
  __mk('bot-1',       600, 220, 'lua-aegis-bot',     'cpu',    'emerald', 'PM2 process',        'auto-restart on crash'),
  __mk('bot-2',       600, 340, 'lua-aegis-user-bot','cpu',    'cyan',    'PM2 process',        'auto-restart on crash'),
  __mk('redis',       600, 460, 'Redis (self-hosted)','bolt',  'rose',    '~50MB working set',  'AOF persist · noeviction'),
  __mk('pm2-ecos',    600, 580, 'ecosystem.config.js','settings','slate', 'PM2 startup',        '3 apps · log rotation'),

  // !!! External services (lane 3, x=900) !!! \\
  __mk('supabase',    900, 60,  'Supabase Pro',      'db',     'amber',   'pg + pg_cron + pg_net','8GB DB · 250GB egress · PITR backup'),
  __mk('r2',          900, 200, 'Cloudflare R2',     'box',    'cyan',    'S3 compat',          'free egress to CF · obfuscated blobs'),
  __mk('discord',     900, 340, 'Discord',           'chat',   'violet',  'gateway + REST',     '32-bot token round-robin · ban shield'),
  __mk('pitr',        900, 460, 'Supabase PITR',     'db',     'amber',   '7-day point-in-time','automatic backup'),

  // !!! pg_cron job catalog (lane 4, x=1200) !!! \\
  __mk('cron-sess',     1200, -40, 'purge-expired-sessions',   'alarm','amber','every 5min', '014'),
  __mk('cron-activity', 1200, 40,  'purge-old-activity',       'alarm','amber','hourly',     '017'),
  __mk('cron-nonces',   1200, 120, 'purge-expired-auth-nonces','alarm','amber','every 5min', '033'),
  __mk('cron-bans',     1200, 200, 'purge-expired-banned-hwids','alarm','amber','daily',     '038'),
  __mk('cron-rclicks',  1200, 280, 'reward-clicks-purge (×3)', 'alarm','amber','differential','059/060/064 — 2d/7d/30d'),
  __mk('cron-rusers',   1200, 360, 'reward-users-purge',       'alarm','amber','daily',      '064 — 7d post key_expire'),
  __mk('cron-rpb',      1200, 440, 'reward-postbacks-purge',   'alarm','amber','daily',      '060 — 90d'),
  __mk('cron-rsig',     1200, 520, 'reward-signal-log-purge',  'alarm','amber','daily',      '061/066 — 14d'),
  __mk('cron-rbl',      1200, 600, 'reward-blacklist-purge',   'alarm','amber','hourly',     '060'),
  __mk('cron-rjan',     1200, 680, 'reward-janitor',           'alarm','amber','daily',      '059 — orphan cleanup'),
  __mk('cron-arol',     1200, 760, 'analytics-rollup',         'alarm','sky',  'daily',      '019'),
  __mk('cron-amon',     1200, 840, 'rollup-analytics-monthly', 'alarm','sky',  'monthly',    '019'),
  __mk('cron-outbox',   1200, 920, 'script-outbound-messages-purge','alarm','amber','every 5min','065'),
]

export const DEPLOY_EDGES: Edge<FlowEdgeData>[] = [
  // client traffic
  { id: 'p-1', source: 'clients',  target: 'cf-dns',   data: { kind: 'request',  label: 'HTTPS' } },
  { id: 'p-2', source: 'clients',  target: 'cf-cdn',   data: { kind: 'request',  label: 'static' } },
  { id: 'p-3', source: 'clients',  target: 'cf-turn',  data: { kind: 'external', label: 'widget JS' } },
  { id: 'p-4', source: 'cf-cdn',   target: 'cf-bypass',data: { kind: 'redirect', label: 'auth path' } },

  // CF → VPS
  { id: 'p-5', source: 'cf-dns',   target: 'nextjs',   data: { kind: 'request',  label: 'proxy → origin' } },
  { id: 'p-6', source: 'cf-cdn',   target: 'nextjs',   data: { kind: 'cache-hit',label: 'miss → origin' } },
  { id: 'p-7', source: 'cf-bypass',target: 'nextjs',   data: { kind: 'request',  label: 'bypass' } },

  // VPS internal
  { id: 'p-8',  source: 'vps',     target: 'nextjs',   data: { kind: 'request',  label: 'PM2' } },
  { id: 'p-9',  source: 'vps',     target: 'bot-1',    data: { kind: 'request',  label: 'PM2' } },
  { id: 'p-10', source: 'vps',     target: 'bot-2',    data: { kind: 'request',  label: 'PM2' } },
  { id: 'p-11', source: 'vps',     target: 'redis',    data: { kind: 'request',  label: 'systemd' } },
  { id: 'p-12', source: 'pm2-ecos',target: 'vps',      data: { kind: 'request',  label: 'startup config' } },

  // VPS → external
  { id: 'p-13', source: 'nextjs',  target: 'redis',    data: { kind: 'cache-hit',label: 'sub-ms localhost' } },
  { id: 'p-14', source: 'nextjs',  target: 'supabase', data: { kind: 'db-write', label: 'pg pool 6543' } },
  { id: 'p-15', source: 'nextjs',  target: 'r2',       data: { kind: 'external', label: 'script blob' } },
  { id: 'p-16', source: 'bot-1',   target: 'nextjs',   data: { kind: 'request',  label: '/api/v3 (loopback)' } },
  { id: 'p-17', source: 'bot-2',   target: 'nextjs',   data: { kind: 'request',  label: '/api/v3 (loopback)' } },
  { id: 'p-18', source: 'bot-1',   target: 'discord',  data: { kind: 'external', label: 'gateway' } },
  { id: 'p-19', source: 'bot-2',   target: 'discord',  data: { kind: 'external', label: 'gateway' } },
  { id: 'p-20', source: 'nextjs',  target: 'discord',  data: { kind: 'external', label: 'OAuth + JIT' } },

  // backup
  { id: 'p-21', source: 'supabase',target: 'pitr',     data: { kind: 'db-write', label: 'auto · 7d' } },

  // cron jobs all live inside Supabase
  ...['cron-sess','cron-activity','cron-nonces','cron-bans','cron-rclicks','cron-rusers','cron-rpb','cron-rsig','cron-rbl','cron-rjan','cron-arol','cron-amon','cron-outbox']
    .map((id, i) => ({ id: `p-cron-${i}`, source: 'supabase', target: id, data: { kind: 'db-write' as const, label: 'in-DB' } })),
]
