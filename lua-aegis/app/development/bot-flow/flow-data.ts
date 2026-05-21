import type { Edge, Node }   from '@xyflow/react'
import type { BlockNodeData, NodeAccent, NodeIcon } from '../_shared/block-node'
import type { FlowEdgeData } from '../_shared/canvas'

// - Discord bot flows: admin (top half y=0-260) + customer (bottom half y=400-900). both hit         - \\
// - lua-aegis /api/v3 over HTTP with Bearer. admin bot has 3 commands; user bot has 14 commands       - \\
// - + 5 panel buttons. v3 API hits Postgres + Redis + Discord (JIT profile).                          - \\

const __mk = (id: string, x: number, y: number, label: string, icon: NodeIcon, accent: NodeAccent, sub?: string, detail?: string)
  : Node<BlockNodeData> => ({
  id, type: 'block', position: { x, y },
  data: { label, sub, detail, icon, accent } as BlockNodeData & Record<string, unknown>,
})

export const BOT_NODES: Node<BlockNodeData>[] = [
  // !!! ADMIN BOT — top half (y=0-260) !!! \\
  __mk('owner',        0,   0,   'Project Owner',           'user',     'violet',  'private Discord guild'),
  __mk('cmd-key',      280, -80, '/key',                    'lock',     'emerald', 'create/list/revoke', '→ /api/v3/keys/*'),
  __mk('cmd-invite',   280, 0,   '/invite',                 'add',      'emerald', 'gen invite_code',    '→ /api/v3/invite_codes'),
  __mk('cmd-ping',     280, 80,  '/ping',                   'bolt',     'slate',   'health'),
  __mk('dc-gw-1',      560, 0,   'Discord Gateway',         'chat',     'violet',  'interactionCreate'),
  __mk('bot-admin',    840, 0,   'lua-aegis-bot',           'cpu',      'emerald', 'PM2 process',        'router → handlers'),
  __mk('api-admin',    1120,0,   'aegis.api.ts',            'routing',  'emerald', 'fetch + Bearer',     'envelope helper'),

  // !!! USER BOT — bottom half (y=400-900) !!! \\
  __mk('customer',     0,   600, 'Script Customer',         'user',     'cyan',    'customer guild'),

  // user-bot command groups (5 lanes)
  __mk('cg-auth',      280, 440, '/login · /logout',        'lock',     'cyan',    'auth group',         '→ /api/v3/me/*'),
  __mk('cg-panel',     280, 520, '/set_panel',              'settings', 'cyan',    'management',         'writes bot_guild_configs'),
  __mk('cg-whitelist', 280, 600, '/whitelist · /un_whitelist · /mass_whitelist', 'add', 'cyan', '+/un + bulk', '→ /api/v3/projects/.../users'),
  __mk('cg-blacklist', 280, 680, '/blacklist · /unblacklist','block',   'rose',    'ban / unban',        'permanent kick'),
  __mk('cg-session',   280, 760, '/view_session · /message_session · /notify_session · /shutdown_session · /kill_session · /force_resethwid', 'magnifier', 'amber', '6 session ops', '→ /api/v3/projects/.../sessions/*'),

  __mk('panel-btn',    280, 860, 'Panel buttons',           'box',      'cyan',    'redeem · resethwid · status', 'on guild panel msg'),

  __mk('dc-gw-2',      560, 600, 'Discord Gateway',         'chat',     'cyan',    'interactionCreate'),
  __mk('bot-user',     840, 600, 'lua-aegis-user-bot',      'cpu',      'cyan',    'PM2 process',        '14 cmds + 5 panel btns'),
  __mk('api-user',     1120,600, 'lua_aegis.api.ts',        'routing',  'cyan',    'fetch + Bearer',     '/users + /sessions + /projects + /me adapters'),

  // !!! SHARED CORE (right column, full height) !!! \\
  __mk('mw-allow',     1380,300, 'middleware __bot_route_patterns', 'shield', 'rose', 'allowlist',  'Bearer paths skip CSRF'),
  __mk('lua-aegis',    1380,140, 'lua-aegis · /api/v3',     'server',   'violet',  'shared by both bots'),
  __mk('lua-aegis-2',  1380,600, 'lua-aegis · /api/v3',     'server',   'violet',  'shared endpoint'),
  __mk('pg',           1680,300, 'Supabase Postgres',       'db',       'amber',   'users · sessions · keys · invite_codes · projects'),
  __mk('redis',        1680,460, 'Redis',                   'bolt',     'rose',    'session cache · TTL refresh'),
  __mk('discord-jit',  1680,140, 'Discord JIT profile',     'chat',     'violet',  'fetched at redeem',   '32-bot round-robin'),
  __mk('guild-cfg',    1680,760, 'bot_guild_configs',       'settings', 'sky',     'direct read · DAL',   'guild-specific panel state'),
]

export const BOT_EDGES: Edge<FlowEdgeData>[] = [
  // admin commands → gw → bot → api → lua-aegis
  { id: 'b-1',  source: 'owner',       target: 'cmd-key',     data: { kind: 'request' } },
  { id: 'b-2',  source: 'owner',       target: 'cmd-invite',  data: { kind: 'request' } },
  { id: 'b-3',  source: 'owner',       target: 'cmd-ping',    data: { kind: 'request' } },
  { id: 'b-4',  source: 'cmd-key',     target: 'dc-gw-1',     data: { kind: 'request' } },
  { id: 'b-5',  source: 'cmd-invite',  target: 'dc-gw-1',     data: { kind: 'request' } },
  { id: 'b-6',  source: 'cmd-ping',    target: 'dc-gw-1',     data: { kind: 'request' } },
  { id: 'b-7',  source: 'dc-gw-1',     target: 'bot-admin',   data: { kind: 'request',  label: 'interactionCreate' } },
  { id: 'b-8',  source: 'bot-admin',   target: 'api-admin',   data: { kind: 'request' } },
  { id: 'b-9',  source: 'api-admin',   target: 'mw-allow',    data: { kind: 'request',  label: 'Bearer' } },
  { id: 'b-10', source: 'mw-allow',    target: 'lua-aegis',   data: { kind: 'request' } },
  { id: 'b-11', source: 'lua-aegis',   target: 'pg',          data: { kind: 'db-write', label: 'controller → DAL' } },
  { id: 'b-12', source: 'lua-aegis',   target: 'discord-jit', data: { kind: 'external', label: 'profile fetch' } },
  { id: 'b-13', source: 'lua-aegis',   target: 'bot-admin',   data: { kind: 'response', label: 'envelope JSON' } },
  { id: 'b-14', source: 'bot-admin',   target: 'owner',       data: { kind: 'response', label: 'Component V2 reply' } },

  // user commands → gw → bot → api → lua-aegis
  { id: 'b-15', source: 'customer',    target: 'cg-auth',     data: { kind: 'request' } },
  { id: 'b-16', source: 'customer',    target: 'cg-panel',    data: { kind: 'request' } },
  { id: 'b-17', source: 'customer',    target: 'cg-whitelist',data: { kind: 'request' } },
  { id: 'b-18', source: 'customer',    target: 'cg-blacklist',data: { kind: 'request' } },
  { id: 'b-19', source: 'customer',    target: 'cg-session',  data: { kind: 'request' } },
  { id: 'b-20', source: 'customer',    target: 'panel-btn',   data: { kind: 'request',  label: 'click' } },
  { id: 'b-21', source: 'cg-auth',     target: 'dc-gw-2',     data: { kind: 'request' } },
  { id: 'b-22', source: 'cg-panel',    target: 'dc-gw-2',     data: { kind: 'request' } },
  { id: 'b-23', source: 'cg-whitelist',target: 'dc-gw-2',     data: { kind: 'request' } },
  { id: 'b-24', source: 'cg-blacklist',target: 'dc-gw-2',     data: { kind: 'request' } },
  { id: 'b-25', source: 'cg-session',  target: 'dc-gw-2',     data: { kind: 'request' } },
  { id: 'b-26', source: 'panel-btn',   target: 'dc-gw-2',     data: { kind: 'request' } },
  { id: 'b-27', source: 'dc-gw-2',     target: 'bot-user',    data: { kind: 'request',  label: 'interactionCreate' } },
  { id: 'b-28', source: 'bot-user',    target: 'api-user',    data: { kind: 'request' } },
  { id: 'b-29', source: 'api-user',    target: 'mw-allow',    data: { kind: 'request',  label: 'Bearer' } },
  { id: 'b-30', source: 'mw-allow',    target: 'lua-aegis-2', data: { kind: 'request' } },
  { id: 'b-31', source: 'lua-aegis-2', target: 'pg',          data: { kind: 'db-write', label: 'redeem · WL · sessions' } },
  { id: 'b-32', source: 'lua-aegis-2', target: 'redis',       data: { kind: 'cache-hit',label: 'sess refresh' } },
  { id: 'b-33', source: 'bot-user',    target: 'guild-cfg',   data: { kind: 'db-write', label: 'direct read · DAL' } },
  { id: 'b-34', source: 'lua-aegis-2', target: 'bot-user',    data: { kind: 'response', label: 'envelope JSON' } },
  { id: 'b-35', source: 'bot-user',    target: 'customer',    data: { kind: 'response', label: 'DM key · Comp V2' } },
]
