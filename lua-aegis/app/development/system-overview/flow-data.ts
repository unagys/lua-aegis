import type { Edge, Node }   from '@xyflow/react'
import type { BlockNodeData, NodeAccent, NodeIcon } from '../_shared/block-node'
import type { FlowEdgeData } from '../_shared/canvas'

// - system-overview React Flow: 3-package architecture topology + external services + DB / Redis    - \\
// - + auth / security middle-tier + cache topology + v8 (deprecated) lane alongside v9 (current).    - \\

const __mk = (id: string, x: number, y: number, label: string, icon: NodeIcon, accent: NodeAccent, sub?: string, detail?: string)
  : Node<BlockNodeData> => ({
  id, type: 'block', position: { x, y },
  data: { label, sub, detail, icon, accent } as BlockNodeData & Record<string, unknown>,
})

export const SYSTEM_NODES: Node<BlockNodeData>[] = [
  // !!! ACTORS — leftmost lane (x=0) !!! \\
  __mk('actor-visitor',  0,   0,   'Reward Visitor',       'user',     'sky',     'browser /r/<slug>', 'gets Turnstile gate + 1–3 ad checkpoints'),
  __mk('actor-player',   0,   140, 'Roblox Player',        'user',     'sky',     'executor + loader', 'HttpGet → /scripts/v4/loaders/<id>.lua'),
  __mk('actor-owner',    0,   280, 'Project Owner',        'user',     'violet',  'dashboard + admin bot', 'creates project / rewards / keys'),
  __mk('actor-customer', 0,   420, 'Script Customer',      'user',     'cyan',    'guild panel button', 'redeems key via /whitelist'),

  // !!! CF EDGE — column 1 (x=300) !!! \\
  __mk('cf',             300, 0,   'Cloudflare Free',      'globe',    'sky',     'DNS · CDN · DDoS shield', 'proxy ON · cache static modules'),
  __mk('cf-turnstile',   300, 140, 'CF Turnstile',         'shield',   'cyan',    'CAPTCHA widget',    'gates /r/<slug> /bootstrap entry'),

  // !!! API SURFACES — column 2 (x=600) !!! \\
  __mk('mw',             600, 0,   'middleware.ts',        'shield',   'violet',  'auth · CSRF · UA gate', 'bot allowlist · loader UA rewrite → /forbidden'),
  __mk('v3',             600, 140, '/api/v3',              'routing',  'violet',  'REST current',      'dashboard + bot endpoints'),
  __mk('v4',             600, 280, '/scripts/v4',          'routing',  'violet',  'loader serve + req modules'),
  __mk('v9',             600, 420, '/api/v9',              'routing',  'emerald', 'loader auth (CURRENT)', 'pl · init · start · heartbeat · script'),
  __mk('v8',             600, 560, '/api/v8',              'routing',  'slate',   'loader auth (DEPRECATED)', 'Sunset header · still served'),

  // !!! lua-aegis CORE — column 3 (x=900) !!! \\
  __mk('lua-aegis',      900, 280, 'lua-aegis (Next.js)',  'server',   'violet',  'app + ws on same port', 'controllers + DAL + crypto + auth'),
  __mk('bot-admin',      900, 0,   'lua-aegis-bot',        'cpu',      'emerald', 'admin discord',     '/key /invite /ping → /api/v3'),
  __mk('bot-user',       900, 560, 'lua-aegis-user-bot',   'cpu',      'cyan',    'customer discord',  '14 commands · panel buttons → /api/v3'),

  // !!! CORE INTERNALS — column 4 (x=1200) !!! \\
  __mk('auth-resolve',   1200,140, 'core/auth/resolver',   'lock',     'amber',   'session + bearer',  'JIT Discord profile fetch'),
  __mk('security',       1200,280, 'core/security',        'shield',   'rose',    'nonce_store · userscript_defense · rate-limit'),
  __mk('crypto',         1200,420, 'core/crypto/ak1',      'lock',     'amber',   'envelope · HMAC',   'AK1 encrypt for v9 payloads'),

  // !!! CACHE / STORAGE — column 5 (x=1500) !!! \\
  __mk('redis',          1500,80,  'Redis (self-hosted)',  'bolt',     'rose',    'sub-ms cache',      'nonces · sessions · reward · script · cap counter'),
  __mk('supabase',       1500,260, 'Supabase Pro',         'db',       'amber',   'postgres + pg_cron + pg_net', '8GB DB · 250GB egress · 16 cron jobs'),
  __mk('r2',             1500,440, 'Cloudflare R2',        'box',      'cyan',    's3-compat',         'obfuscated script blobs · free egress to CF'),
  __mk('cfg-tables',     1500,620, 'projects.settings_json · project_banned_hwids', 'settings', 'violet', 'config assets', 'partial idx on bans'),

  // !!! EXTERNAL — column 6 (x=1820) !!! \\
  __mk('providers',      1820,80,  'Ad Providers',         'globe',    'amber',   '4 active · 5 stub', 'Linkvertise · Work.ink · Lootlabs · Demo · stubs'),
  __mk('discord',        1820,260, 'Discord',              'chat',     'violet',  'oauth + gateway + REST', 'JIT profile w/ 32-bot round-robin'),
  __mk('roblox',         1820,440, 'Roblox',               'globe',    'sky',     'HttpGet from executor', 'loader UA allowlist gate'),
]

export const SYSTEM_EDGES: Edge<FlowEdgeData>[] = [
  // actors → CF
  { id: 'so-1',  source: 'actor-visitor',  target: 'cf',           data: { kind: 'request',  label: '/r/<slug>' } },
  { id: 'so-2',  source: 'actor-player',   target: 'cf',           data: { kind: 'request',  label: '/scripts/v4 · /api/v9' } },
  { id: 'so-3',  source: 'actor-owner',    target: 'cf',           data: { kind: 'request',  label: '/dashboard' } },
  { id: 'so-4',  source: 'actor-owner',    target: 'bot-admin',    data: { kind: 'request',  label: 'slash cmd' } },
  { id: 'so-5',  source: 'actor-customer', target: 'bot-user',     data: { kind: 'request',  label: 'panel btn' } },
  { id: 'so-6',  source: 'cf-turnstile',   target: 'actor-visitor',data: { kind: 'external', label: 'widget JS' } },

  // CF → API surfaces
  { id: 'so-7',  source: 'cf',             target: 'mw',           data: { kind: 'request',  label: 'origin (cache miss)' } },
  { id: 'so-8',  source: 'mw',             target: 'v3',           data: { kind: 'request' } },
  { id: 'so-9',  source: 'mw',             target: 'v4',           data: { kind: 'request' } },
  { id: 'so-10', source: 'mw',             target: 'v9',           data: { kind: 'request' } },
  { id: 'so-11', source: 'mw',             target: 'v8',           data: { kind: 'request',  label: 'sunset header' } },

  // bots → v3
  { id: 'so-12', source: 'bot-admin',      target: 'v3',           data: { kind: 'request',  label: 'Bearer' } },
  { id: 'so-13', source: 'bot-user',       target: 'v3',           data: { kind: 'request',  label: 'Bearer' } },

  // API surfaces → core
  { id: 'so-14', source: 'v3',             target: 'lua-aegis',    data: { kind: 'request' } },
  { id: 'so-15', source: 'v4',             target: 'lua-aegis',    data: { kind: 'request' } },
  { id: 'so-16', source: 'v9',             target: 'lua-aegis',    data: { kind: 'request' } },
  { id: 'so-17', source: 'v8',             target: 'lua-aegis',    data: { kind: 'request' } },

  // core → internals
  { id: 'so-18', source: 'lua-aegis',      target: 'auth-resolve', data: { kind: 'request' } },
  { id: 'so-19', source: 'lua-aegis',      target: 'security',     data: { kind: 'request' } },
  { id: 'so-20', source: 'lua-aegis',      target: 'crypto',       data: { kind: 'request' } },

  // internals → backing
  { id: 'so-21', source: 'auth-resolve',   target: 'redis',        data: { kind: 'cache-hit',label: 'session row' } },
  { id: 'so-22', source: 'security',       target: 'redis',        data: { kind: 'cache-hit',label: 'nonce SETNX' } },
  { id: 'so-23', source: 'lua-aegis',      target: 'supabase',     data: { kind: 'db-write', label: 'pg pool 6543' } },
  { id: 'so-24', source: 'lua-aegis',      target: 'r2',           data: { kind: 'external', label: 'script blob' } },
  { id: 'so-25', source: 'lua-aegis',      target: 'cfg-tables',   data: { kind: 'db-write', label: 'settings_json · bans' } },

  // external integrations
  { id: 'so-26', source: 'lua-aegis',      target: 'providers',    data: { kind: 'redirect', label: 'visitor →' } },
  { id: 'so-27', source: 'providers',      target: 'lua-aegis',    data: { kind: 'external-resp', label: 'S2S postback · HMAC' } },
  { id: 'so-28', source: 'auth-resolve',   target: 'discord',      data: { kind: 'external', label: 'OAuth + JIT' } },
  { id: 'so-29', source: 'bot-admin',      target: 'discord',      data: { kind: 'external', label: 'gateway' } },
  { id: 'so-30', source: 'bot-user',       target: 'discord',      data: { kind: 'external', label: 'gateway' } },
  { id: 'so-31', source: 'actor-player',   target: 'roblox',       data: { kind: 'request',  label: 'in-game ctx' } },
]
