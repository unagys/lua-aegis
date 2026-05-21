import type { Edge, Node }   from '@xyflow/react'
import type { BlockNodeData, NodeAccent, NodeIcon } from '../_shared/block-node'
import type { FlowEdgeData } from '../_shared/canvas'

// - FK relationship graph across all reward/exec/config/audit tables. red dashed edges = no FK    - \\
// - (loose reference); solid arrows = ON DELETE CASCADE chain. Retention badges show per-table TTL - \\
// - + which pg_cron job purges it.                                                                  - \\

const __mk = (id: string, x: number, y: number, label: string, icon: NodeIcon, accent: NodeAccent, sub?: string, detail?: string)
  : Node<BlockNodeData> => ({
  id, type: 'block', position: { x, y },
  data: { label, sub, detail, icon, accent } as BlockNodeData & Record<string, unknown>,
})

export const DATA_NODES: Node<BlockNodeData>[] = [
  // !!! CONFIG (violet) — left column !!! \\
  __mk('accounts',                    0,   0,   'accounts',                       'user',    'violet',  'owner profile',      'permanent'),
  __mk('projects',                    0,   100, 'projects',                       'box',     'violet',  'per-owner product',  '+ settings_json JSONB'),
  __mk('scripts',                     0,   200, 'scripts',                        'code',    'violet',  '+ R2 file_path',     'cached script_by_id 1h'),
  __mk('rewards',                     0,   320, 'rewards',                        'star',    'violet',  'reward config',      'cached'),
  __mk('reward_checkpoints',          0,   420, 'reward_checkpoints',             'routing', 'violet',  '1:N from reward',    'cached'),
  __mk('reward_provider_credentials', 0,   520, 'reward_provider_credentials',    'lock',    'violet',  'owner API tokens',   'cached'),
  __mk('bot_guild_configs',           0,   620, 'bot_guild_configs',              'settings','violet',  'user-bot per-guild', 'panel msg + role IDs'),
  __mk('roblox_places',               0,   720, 'roblox_places',                  'box',     'violet',  'place metadata cache','migration 010'),

  // !!! EXEC (emerald) — middle column !!! \\
  __mk('users',                       340, 0,   'users',                          'user',    'emerald', 'durable keys',       'untouched · permanent · + reward_id polymorph'),
  __mk('unused_keys',                 340, 100, 'unused_keys',                    'add',     'emerald', 'pre-claim pool',     'drains on first claim'),
  __mk('invite_codes',                340, 200, 'invite_codes',                   'lock',    'emerald', 'one-time / pool',    '/invite admin cmd'),
  __mk('sessions',                    340, 320, 'sessions',                       'bolt',    'emerald', 'TTL-bounded · started boolean', 'Redis row+TTL cache · 5min purge cron'),
  __mk('auth_nonces',                 340, 440, 'auth_nonces',                    'lock',    'emerald', 'PG fallback',        'Redis primary · 5min cron purge'),
  __mk('script_outbound_messages',    340, 540, 'script_outbound_messages',       'chat',    'emerald', 'WS queue',           'TTL 5min · purge cron (065)'),
  __mk('project_banned_hwids',        340, 640, 'project_banned_hwids',           'block',   'emerald', 'partial idx',        'cron purge expired (038)'),

  // !!! REWARD (fuchsia) — right column !!! \\
  __mk('reward_clicks',               700, 0,   'reward_clicks',                  'user',    'fuchsia', 'differential retention','2d abandoned / 7d completed / 30d blocked'),
  __mk('reward_completions',          700, 100, 'reward_completions',             'check',   'fuchsia', 'CASCADE w/ clicks',  'UNIQUE(click_token, cp_id) idempotency'),
  __mk('reward_signal_log',           700, 200, 'reward_signal_log',              'shield',  'fuchsia', '14d · aggregate row','UNIQUE(click_token, checkpoint_id) dedup (066)'),
  __mk('reward_postbacks',            700, 320, 'reward_postbacks',               'chat',    'fuchsia', '90d · idempotent',   'provider S2S audit'),
  __mk('reward_blacklist',            700, 420, 'reward_blacklist',               'block',   'fuchsia', 'expired-only',       'cached SET · cron purge'),
  __mk('reward_analytics_daily',      700, 520, 'reward_analytics_daily',         'db',      'fuchsia', 'nightly rollup',     'fed from clicks + completions'),

  // !!! AUDIT (sky) — far right column !!! \\
  __mk('activity',                    1050,80,  'activity',                       'magnifier','sky',    '24h retention',      'cron purge (017)'),
  __mk('analytics',                   1050,200, 'analytics',                      'db',      'sky',     'rolling 30d',        'increment_analytics RPC'),
  __mk('analytics_monthly',           1050,320, 'analytics_monthly',              'db',      'sky',     'permanent rollup',   'pg_cron rollup'),
  __mk('schema_migrations',           1050,440, 'schema_migrations (meta)',       'settings','slate',   'migration tracker',  '067 latest'),
  __mk('rpc-fns',                     1050,560, 'RPC functions',                  'cpu',     'slate',   'analytics_increment · evaluate_signals · consume_nonce_pg'),
]

export const DATA_EDGES: Edge<FlowEdgeData>[] = [
  // FK cascades (solid)
  { id: 'fk-1',  source: 'accounts',          target: 'projects',                  data: { kind: 'db-write', label: 'CASCADE' } },
  { id: 'fk-2',  source: 'projects',          target: 'scripts',                   data: { kind: 'db-write' } },
  { id: 'fk-3',  source: 'projects',          target: 'rewards',                   data: { kind: 'db-write', label: 'CASCADE' } },
  { id: 'fk-4',  source: 'rewards',           target: 'reward_checkpoints',        data: { kind: 'db-write', label: 'CASCADE' } },
  { id: 'fk-5',  source: 'rewards',           target: 'reward_clicks',             data: { kind: 'db-write', label: 'CASCADE' } },
  { id: 'fk-6',  source: 'rewards',           target: 'reward_blacklist',          data: { kind: 'db-write', label: 'CASCADE' } },
  { id: 'fk-7',  source: 'rewards',           target: 'reward_signal_log',         data: { kind: 'db-write', label: 'CASCADE' } },
  { id: 'fk-8',  source: 'reward_clicks',     target: 'reward_completions',        data: { kind: 'db-write', label: 'CASCADE click_id' } },
  { id: 'fk-9',  source: 'reward_checkpoints',target: 'reward_completions',        data: { kind: 'db-write', label: 'CASCADE cp_id' } },
  { id: 'fk-10', source: 'accounts',          target: 'reward_postbacks',          data: { kind: 'db-write', label: 'CASCADE owner_id' } },
  { id: 'fk-11', source: 'projects',          target: 'sessions',                  data: { kind: 'db-write' } },
  { id: 'fk-12', source: 'projects',          target: 'analytics',                 data: { kind: 'db-write' } },
  { id: 'fk-13', source: 'scripts',           target: 'users',                     data: { kind: 'db-write' } },
  { id: 'fk-14', source: 'scripts',           target: 'unused_keys',               data: { kind: 'db-write' } },
  { id: 'fk-15', source: 'scripts',           target: 'activity',                  data: { kind: 'db-write' } },
  { id: 'fk-16', source: 'reward_checkpoints',target: 'reward_provider_credentials',data: { kind: 'db-write', label: 'SET NULL' } },
  { id: 'fk-17', source: 'rewards',           target: 'users',                     data: { kind: 'db-write', label: 'reward_id (polymorph)' } },
  { id: 'fk-18', source: 'accounts',          target: 'invite_codes',              data: { kind: 'db-write' } },
  { id: 'fk-19', source: 'projects',          target: 'project_banned_hwids',      data: { kind: 'db-write', label: 'CASCADE' } },
  { id: 'fk-20', source: 'projects',          target: 'bot_guild_configs',         data: { kind: 'db-write', label: 'CASCADE' } },
  { id: 'fk-21', source: 'rewards',           target: 'reward_analytics_daily',    data: { kind: 'db-write', label: 'rollup src' } },

  // loose references (red dashed)
  { id: 'lo-1', source: 'reward_clicks', target: 'reward_postbacks',     data: { kind: 'invalidate', label: 'click_id text (no FK)' } },
  { id: 'lo-2', source: 'reward_clicks', target: 'reward_signal_log',    data: { kind: 'invalidate', label: 'click_token text' } },
  { id: 'lo-3', source: 'rpc-fns',       target: 'analytics',            data: { kind: 'invalidate', label: 'analytics_increment' } },
  { id: 'lo-4', source: 'rpc-fns',       target: 'reward_signal_log',    data: { kind: 'invalidate', label: 'evaluate_signals' } },
  { id: 'lo-5', source: 'rpc-fns',       target: 'auth_nonces',          data: { kind: 'invalidate', label: 'consume_nonce_pg' } },
  { id: 'lo-6', source: 'rpc-fns',       target: 'analytics_monthly',    data: { kind: 'invalidate', label: 'rollup_monthly' } },
]
