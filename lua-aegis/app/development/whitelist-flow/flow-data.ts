import type { Edge, Node }   from '@xyflow/react'
import type { BlockNodeData, NodeAccent, NodeIcon } from '../_shared/block-node'
import type { FlowEdgeData } from '../_shared/canvas'

// - v9 script execution flow (CURRENT): loader fetch → preload → init → start → heartbeat → script - \\
// - + WebSocket upgrade + tamper kicks + owner-initiated kick + v8 deprecated lane (shadow shown).   - \\

const __mk = (id: string, x: number, y: number, label: string, icon: NodeIcon, accent: NodeAccent, sub?: string, detail?: string)
  : Node<BlockNodeData> => ({
  id, type: 'block', position: { x, y },
  data: { label, sub, detail, icon, accent } as BlockNodeData & Record<string, unknown>,
})

export const WHITELIST_NODES: Node<BlockNodeData>[] = [
  // !!! Phase 01 — loader fetch (y=0) !!! \\
  __mk('player',         0,   0,   'Roblox Player',           'user',    'sky',     'executor + game:HttpGet'),
  __mk('cf-cdn',         260, 0,   'Cloudflare CDN',          'globe',   'sky',     'cache loader.lua + req modules', 'TTL 1h · purge on update'),
  __mk('ua-gate',        520, -110,'UA allowlist gate',       'shield',  'rose',    'lib/constants',     '__loader_allowed_ua_patterns'),
  __mk('forbidden',      520, 110, '/forbidden',              'block',   'rose',    'browser rewrite',   'middleware → React 403 page'),
  __mk('loader-route',   780, 0,   '/scripts/v4/loaders',     'code',    'violet',  '<id>.lua',          'obfuscated loader template'),
  __mk('req-modules',    1040,0,   '/scripts/v4/req/*.luau',  'code',    'violet',  'luaegisinit · _ui.message', 'static · CF-cached'),

  // !!! Phase 02 — preload (y=160) !!! \\
  __mk('pl-route',       0,   160, '/api/v9/pl',              'lock',    'violet',  'bsdata HMAC',       'verify seed + build_ts'),
  __mk('redis-nonce-1',  260, 160, 'Redis nonce:preload',     'bolt',    'rose',    'SETNX EX',          'replay protection · 5min TTL'),
  __mk('nonce-pg',       260, 280, 'auth_nonces (PG)',        'lock',    'amber',   'fallback',          'used if Redis miss · cron purge'),
  __mk('crypto-ak1',     520, 160, 'core/crypto/ak1',         'lock',    'amber',   'AK1 envelope',      'sign → next-stage URL'),

  // !!! Phase 03 — auth init (y=320) !!! \\
  __mk('auth-init',      0,   320, '/api/v9/auth/init',       'shield',  'emerald', 'AK1 verify',        'controller v9.auth_init'),
  __mk('script-cache',   260, 320, 'script:id:<uuid>',        'bolt',    'rose',    'Redis 1h TTL',      'round 8 — 7 invalidation sites'),
  __mk('banned-hwid',    260, 440, 'project_banned_hwids',    'block',   'rose',    'partial idx',       'rejects banned · captures roblox_username'),
  __mk('users-resolve',  520, 320, 'users / unused_keys',     'db',      'amber',   'resolve_key',       'first-claim promote unused → users'),
  __mk('discord-jit',    780, 320, 'Discord profile JIT',     'chat',    'violet',  '24h LRU · neg cache','32 bot token round-robin'),

  // !!! Phase 04 — auth start / HWID binding (y=480) !!! \\
  __mk('auth-start',     0,   480, '/api/v9/auth/start',      'lock',    'amber',   'binding stamp',     'sets bound_ip · bound_hwid · ws_token'),
  __mk('session-write',  260, 480, 'sessions UPDATE',         'db',      'amber',   'started=true',      'expires_at + 5min'),
  __mk('session-meta',   260, 600, 'sessions.metadata JSONB', 'settings','sky',     'ws_token · kick_at','per-session control state'),
  __mk('session-cache',  520, 480, 'sess:row:<id>',           'bolt',    'rose',    'Redis seed',        'round 6 — full row + TTL'),

  // !!! Phase 05 — heartbeat + script serve + WS (y=640) !!! \\
  __mk('heartbeat',      0,   640, '/api/v9/heartbeat',       'shield',  'cyan',    'every 30s',        'Redis EXPIRE refresh · no PG read'),
  __mk('script-serve',   260, 640, '/api/v9/script_serve',    'box',     'violet',  'R2 fetch',         'AK1 encrypt body to executor'),
  __mk('r2',             520, 640, 'Cloudflare R2',           'box',     'cyan',    'obfuscated blob'),
  __mk('ws-upgrade',     780, 640, 'WS /ws/session',          'bolt',    'fuchsia', 'ws_token gated',   'server.ts upgrade handler'),
  __mk('ws-tick',        1040,640, 'WS tick + pump',          'alarm',   'fuchsia', '25s default tick', 'sessionkill · message · shutdown frames'),
  __mk('outbound-msg',   1040,520, 'script_outbound_messages','chat',    'emerald', 'TTL 5min',         'queued msgs drained to player'),

  // !!! v8 DEPRECATED LANE (y=820, slate shadow) !!! \\
  __mk('v8-flow',        0,   820, '/api/v8/auth/* (DEPRECATED)','code', 'slate',   'sunset header',    'still served · same flow as v9 minus cache'),

  // !!! Termination (y=970) !!! \\
  __mk('tamper-kick',    0,   970, '/api/v9/v9_tamper_kick',  'block',   'rose',    'self-report',      'force-expire + ban hwid + capture username'),
  __mk('sessionkill',    260, 970, 'sessionkill frame',       'block',   'rose',    'WS push',          'player removed → DELETE session row'),
  __mk('owner-kick',     520, 970, 'metadata.kick_at',        'alarm',   'amber',   'scheduled kick',   'notify_shutdown via WS'),
  __mk('session-purge',  780, 970, 'pg_cron purge-expired',   'alarm',   'amber',   'every 5min',       'DELETE sessions WHERE expires_at < now'),
]

export const WHITELIST_EDGES: Edge<FlowEdgeData>[] = [
  // phase 01
  { id: 'w-1',  source: 'player',        target: 'cf-cdn',        data: { kind: 'request',  label: 'GET loader.lua' } },
  { id: 'w-2',  source: 'cf-cdn',        target: 'loader-route',  data: { kind: 'request',  label: 'miss → origin' } },
  { id: 'w-3',  source: 'loader-route',  target: 'ua-gate',       data: { kind: 'request',  label: 'check UA' } },
  { id: 'w-4',  source: 'ua-gate',       target: 'forbidden',     data: { kind: 'branch-fail', label: 'browser non-exec' } },
  { id: 'w-5',  source: 'loader-route',  target: 'player',        data: { kind: 'response', label: 'loader.lua' } },
  { id: 'w-6',  source: 'loader-route',  target: 'req-modules',   data: { kind: 'request',  label: 'require(...)' } },
  // phase 02
  { id: 'w-7',  source: 'player',        target: 'pl-route',      data: { kind: 'request',  label: '?s=bsdata' } },
  { id: 'w-8',  source: 'pl-route',      target: 'redis-nonce-1', data: { kind: 'cache-hit',label: 'consume SETNX' } },
  { id: 'w-9',  source: 'redis-nonce-1', target: 'nonce-pg',      data: { kind: 'branch-fail', label: 'fallback if miss' } },
  { id: 'w-10', source: 'pl-route',      target: 'crypto-ak1',    data: { kind: 'request',  label: 'seal next-stage' } },
  // phase 03
  { id: 'w-11', source: 'crypto-ak1',    target: 'auth-init',     data: { kind: 'redirect', label: 'AK1 key' } },
  { id: 'w-12', source: 'auth-init',     target: 'script-cache',  data: { kind: 'cache-hit',label: 'script_by_id' } },
  { id: 'w-13', source: 'auth-init',     target: 'banned-hwid',   data: { kind: 'db-write', label: 'reject if banned' } },
  { id: 'w-14', source: 'auth-init',     target: 'users-resolve', data: { kind: 'db-write', label: 'resolve_key' } },
  { id: 'w-15', source: 'auth-init',     target: 'discord-jit',   data: { kind: 'external', label: 'profile fetch' } },
  // phase 04
  { id: 'w-16', source: 'auth-init',     target: 'auth-start',    data: { kind: 'redirect' } },
  { id: 'w-17', source: 'auth-start',    target: 'session-write', data: { kind: 'db-write', label: 'binding + started' } },
  { id: 'w-18', source: 'session-write', target: 'session-meta',  data: { kind: 'db-write', label: 'ws_token · kick_at' } },
  { id: 'w-19', source: 'session-write', target: 'session-cache', data: { kind: 'cache-hit',label: 'seed full row' } },
  // phase 05
  { id: 'w-20', source: 'auth-start',    target: 'heartbeat',     data: { kind: 'redirect', label: 'loop' } },
  { id: 'w-21', source: 'heartbeat',     target: 'session-cache', data: { kind: 'cache-hit',label: 'EXPIRE refresh' } },
  { id: 'w-22', source: 'auth-start',    target: 'script-serve',  data: { kind: 'redirect' } },
  { id: 'w-23', source: 'script-serve',  target: 'r2',            data: { kind: 'external', label: 'fetch blob' } },
  { id: 'w-24', source: 'auth-start',    target: 'ws-upgrade',    data: { kind: 'terminal', label: 'ws_token' } },
  { id: 'w-25', source: 'ws-upgrade',    target: 'ws-tick',       data: { kind: 'cache-hit',label: 'open' } },
  { id: 'w-26', source: 'outbound-msg',  target: 'ws-tick',       data: { kind: 'db-write', label: 'drain → push' } },
  // termination
  { id: 'w-27', source: 'heartbeat',     target: 'tamper-kick',   data: { kind: 'branch-fail', label: 'mismatch' } },
  { id: 'w-28', source: 'tamper-kick',   target: 'banned-hwid',   data: { kind: 'db-write', label: 'INSERT ban' } },
  { id: 'w-29', source: 'ws-tick',       target: 'sessionkill',   data: { kind: 'branch-fail', label: 'frame' } },
  { id: 'w-30', source: 'heartbeat',     target: 'owner-kick',    data: { kind: 'branch-fail', label: 'kick_at past' } },
  { id: 'w-31', source: 'owner-kick',    target: 'ws-tick',       data: { kind: 'response',  label: 'notify_shutdown' } },
  { id: 'w-32', source: 'sessionkill',   target: 'session-purge', data: { kind: 'db-write', label: 'DELETE row' } },
  // v8 shadow
  { id: 'w-33', source: 'player',        target: 'v8-flow',       data: { kind: 'request',  label: 'legacy clients' } },
]
