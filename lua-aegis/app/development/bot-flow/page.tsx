'use client'

import Link from 'next/link'
import { AltArrowLeft, Cpu, ShieldCheck, Routing } from '@solar-icons/react'
import { DevFlowCanvas } from '../_shared/canvas'
import { BOT_NODES, BOT_EDGES } from './flow-data'

// - Discord bot flows: admin (lua-aegis-bot) + customer (lua-aegis-user-bot). Each bot is a       - \\
// - separate Node process; both talk to lua-aegis over HTTP /api/v3 with Bearer API key auth.     - \\

interface Command {
  invocation : string
  who        : string
  description: string
  api_endpoint: string
  db_impact  : string
}

const __ADMIN_COMMANDS: Command[] = [
  {
    invocation  : '/key list',
    who         : 'project owner',
    description : 'list all keys (claimed + unclaimed) for a script',
    api_endpoint: 'GET /api/v3/projects/<uuid>/keys',
    db_impact   : 'SELECT users + unused_keys WHERE script_id = <uuid>',
  },
  {
    invocation  : '/key create',
    who         : 'project owner',
    description : 'generate N unused keys for a script (bulk)',
    api_endpoint: 'POST /api/v3/projects/<uuid>/keys',
    db_impact   : 'INSERT N rows into unused_keys',
  },
  {
    invocation  : '/key revoke',
    who         : 'project owner',
    description : 'revoke a claimed key by user_key OR HWID',
    api_endpoint: 'POST /api/v3/projects/<uuid>/users/ban',
    db_impact   : 'UPDATE users.status=banned + INSERT project_banned_hwids',
  },
  {
    invocation  : '/invite',
    who         : 'admin',
    description : 'mint an invite code for onboarding new owners',
    api_endpoint: 'POST /api/v3/accounts/invite',
    db_impact   : 'INSERT invite_codes',
  },
  {
    invocation  : '/ping',
    who         : 'anyone',
    description : 'bot liveness check',
    api_endpoint: 'none (no API call)',
    db_impact   : 'none',
  },
]

const __USER_COMMANDS: Command[] = [
  {
    invocation  : '/whitelist add',
    who         : 'customer (panel button)',
    description : 'add caller to script whitelist using their Discord ID + bound HWID',
    api_endpoint: 'POST /api/v3/projects/<uuid>/users/redeem',
    db_impact   : 'INSERT users (claim key from unused_keys) OR UPDATE existing',
  },
  {
    invocation  : '/whitelist remove',
    who         : 'customer',
    description : 'self-remove from whitelist',
    api_endpoint: 'DELETE /api/v3/projects/<uuid>/users/<user_id>',
    db_impact   : 'DELETE users row',
  },
  {
    invocation  : '/redeem',
    who         : 'customer',
    description : 'redeem an invite/promo code in a guild',
    api_endpoint: 'POST /api/v3/accounts/redeem',
    db_impact   : 'UPDATE invite_codes (claim) + grant access',
  },
  {
    invocation  : '/sessions',
    who         : 'customer',
    description : 'view active script sessions for their key',
    api_endpoint: 'GET /api/v3/projects/<uuid>/users/<id>/sessions',
    db_impact   : 'SELECT sessions WHERE user_id (TTL-filtered)',
  },
  {
    invocation  : 'panel buttons',
    who         : 'customer (UI clicks)',
    description : 'guild config-driven buttons (Get Key, Status, Get Script)',
    api_endpoint: 'various /api/v3/projects/<uuid>/users/*',
    db_impact   : 'depends on button — typically SELECT users + project',
  },
]

function CommandTable({ commands, accent }: { commands: Command[]; accent: 'emerald' | 'sky' }) {
  const cls = accent === 'emerald' ? 'text-emerald-300' : 'text-sky-300'
  return (
    <div className="rounded-xl bg-[#0a0a0c] ring-1 ring-white/8 p-4 font-mono text-[11px] overflow-x-auto">
      <div className="grid grid-cols-[180px_120px_1.5fr_1fr_1.2fr] gap-3 text-white/55 mb-2 border-b border-white/10 pb-2">
        <div>invocation</div>
        <div>who</div>
        <div>description</div>
        <div>API endpoint</div>
        <div>DB impact</div>
      </div>
      {commands.map(c => (
        <div key={c.invocation} className="grid grid-cols-[180px_120px_1.5fr_1fr_1.2fr] gap-3 py-1.5 border-b border-white/5 last:border-0 text-white/80">
          <code className={cls}>{c.invocation}</code>
          <div className="text-white/55">{c.who}</div>
          <div className="text-white/75 leading-tight">{c.description}</div>
          <code className="text-white/55 text-[10px]">{c.api_endpoint}</code>
          <div className="text-white/55 leading-tight text-[10px]">{c.db_impact}</div>
        </div>
      ))}
    </div>
  )
}

export default function BotFlowPage() {
  return (
    <div className="pt-8 pb-16 px-6 md:px-10 lg:px-14">
      <div className="max-w-5xl mx-auto">

        <Link href="/development" className="inline-flex items-center gap-1 text-[12px] text-white/55 hover:text-white/85 mb-6">
          <AltArrowLeft size={14} weight="Bold" /> dev hub
        </Link>

        <h1 className="text-3xl font-semibold tracking-tight text-white">Discord Bot Flows</h1>
        <p className="text-[14px] text-white/65 mt-2 leading-relaxed">
          Two bot processes, two audiences. Both talk to lua-aegis over HTTP{' '}
          <code className="font-mono text-white/85">/api/v3</code> with Bearer API key auth — no
          direct PG access. <code className="font-mono text-white/85">__bot_route_patterns</code> in{' '}
          <code className="font-mono text-white/85">middleware.ts</code> allowlists bot-facing endpoints
          (skip CSRF + cookie checks).
        </p>

        {/* - flow canvas: admin top-half + customer bottom-half - */}
        <div className="mt-8">
          <DevFlowCanvas nodes={BOT_NODES} edges={BOT_EDGES} height={620} />
        </div>

        <section className="mt-10">
          <div className="text-[10px] font-mono uppercase tracking-widest text-emerald-300/70 mb-2">PACKAGE A · ADMIN</div>
          <h2 className="text-xl font-semibold text-white mb-2 flex items-center gap-2">
            <Cpu size={18} weight="Bold" color="rgb(110 231 183)" />
            lua-aegis-bot/
          </h2>
          <p className="text-[13px] text-white/65 mb-4 leading-relaxed">
            Owner-facing slash commands. Lives in the project owner's private Discord (or
            a personal DM with the bot). Used to manage scripts + keys + invites.
          </p>

          <pre className="text-[11px] font-mono text-white/75 bg-[#0a0a0c] ring-1 ring-white/8 rounded-xl p-4 overflow-x-auto leading-relaxed mb-4">{`
  owner → /key list → Discord gateway
                          │
                          ▼
              ┌──────────────────────┐
              │   lua-aegis-bot      │ (Node process, PM2-managed)
              │                      │
              │   router → handler   │
              │       │              │
              │       ▼              │
              │   aegis.api.ts       │ → fetch w/ Authorization: Bearer
              └──────────┬───────────┘
                         │
                         ▼ HTTP /api/v3/projects/<uuid>/keys
              ┌──────────────────────┐
              │      lua-aegis       │ (Next.js)
              │   middleware.ts      │ allowlist bot path → skip CSRF
              │       │              │
              │       ▼              │
              │   v3 controller      │ → DAL → Supabase
              └──────────┬───────────┘
                         │
                         ▼ JSON response
              ┌──────────────────────┐
              │   bot renders Component V2 message ───→ owner   │
              └─────────────────────────────────────────────────┘
`}</pre>

          <CommandTable commands={__ADMIN_COMMANDS} accent="emerald" />
        </section>

        <section className="mt-12">
          <div className="text-[10px] font-mono uppercase tracking-widest text-sky-300/70 mb-2">PACKAGE B · CUSTOMER-FACING</div>
          <h2 className="text-xl font-semibold text-white mb-2 flex items-center gap-2">
            <Cpu size={18} weight="Bold" color="rgb(125 211 252)" />
            lua-aegis-user-bot/
          </h2>
          <p className="text-[13px] text-white/65 mb-4 leading-relaxed">
            End-user whitelist panel. Owner installs this bot in their customer-facing
            Discord guild + configures via{' '}
            <code className="font-mono text-white/85">bot_guild_configs</code> table. Renders panel
            messages with Component V2 buttons (Get Key, Status, etc.).
          </p>

          <pre className="text-[11px] font-mono text-white/75 bg-[#0a0a0c] ring-1 ring-white/8 rounded-xl p-4 overflow-x-auto leading-relaxed mb-4">{`
  customer → clicks "Get Key" button → Discord gateway
                                          │
                                          ▼
                          ┌──────────────────────────┐
                          │  lua-aegis-user-bot      │
                          │                          │
                          │  interactionCreate       │
                          │     │                    │
                          │     ▼ panel_message_     │
                          │     render.ts            │
                          │     │                    │
                          │     ▼                    │
                          │  lua_aegis.api.ts        │ → HTTP /api/v3 + Bearer
                          │                          │
                          │  guild_config.manager    │ → Supabase direct read
                          └──────────┬───────────────┘
                                     │ HTTP /api/v3/projects/<uuid>/users/redeem
                                     ▼
                          ┌──────────────────────────┐
                          │       lua-aegis          │
                          │   v3 redeem controller   │
                          │   → claim from unused_   │
                          │     keys → users INSERT  │
                          └──────────┬───────────────┘
                                     │
                                     ▼ JSON { user_key, expires_at }
                          ┌──────────────────────────┐
                          │   bot renders DM with key + button to bind HWID  │
                          └───────────────────────────────────────────────────┘
`}</pre>

          <CommandTable commands={__USER_COMMANDS} accent="sky" />
        </section>

        <section className="mt-12">
          <div className="text-[10px] font-mono uppercase tracking-widest text-violet-300/70 mb-2">CONVENTIONS</div>
          <h2 className="text-xl font-semibold text-white mb-3">Bot code patterns</h2>
          <ul className="text-[13px] text-white/70 space-y-2 leading-relaxed">
            <li className="flex gap-2"><ShieldCheck size={14} color="rgb(196 181 253)" weight="Bold" className="mt-1 shrink-0" /><span><strong className="text-white">Component V2 only</strong> — every reply uses <code className="font-mono text-white/85">component.build_message(...)</code> (flag 32768 auto-set). No legacy embeds, no plain content.</span></li>
            <li className="flex gap-2"><ShieldCheck size={14} color="rgb(196 181 253)" weight="Bold" className="mt-1 shrink-0" /><span><strong className="text-white">No <code className="font-mono text-white/85">.cache</code> access</strong> on Discord guild/role/member — always <code className="font-mono text-white/85">.fetch()</code>. Default cache is enabled but contents not guaranteed.</span></li>
            <li className="flex gap-2"><ShieldCheck size={14} color="rgb(196 181 253)" weight="Bold" className="mt-1 shrink-0" /><span><strong className="text-white">Public announcements</strong> use <code className="font-mono text-white/85">channel.send()</code> not <code className="font-mono text-white/85">followUp()</code> — followUp can be nuked by <code className="font-mono text-white/85">deleteReply()</code>.</span></li>
            <li className="flex gap-2"><ShieldCheck size={14} color="rgb(196 181 253)" weight="Bold" className="mt-1 shrink-0" /><span><strong className="text-white">Every <code className="font-mono text-white/85">catch</code></strong> calls <code className="font-mono text-white/85">log_error(client, err, &quot;Context&quot;, ctx)</code>.</span></li>
            <li className="flex gap-2"><ShieldCheck size={14} color="rgb(196 181 253)" weight="Bold" className="mt-1 shrink-0" /><span><strong className="text-white">All Discord-bot-facing API endpoints</strong> in lua-aegis must be added to <code className="font-mono text-white/85">__bot_route_patterns</code> in <code className="font-mono text-white/85">middleware.ts</code>, else they 401 before reaching the controller.</span></li>
            <li className="flex gap-2"><ShieldCheck size={14} color="rgb(196 181 253)" weight="Bold" className="mt-1 shrink-0" /><span><strong className="text-white">English-only user-visible copy</strong> per CLAUDE.md. Code comments + commit messages may be bilingual / Indonesian.</span></li>
          </ul>
        </section>

        <section className="mt-12">
          <div className="text-[10px] font-mono uppercase tracking-widest text-violet-300/70 mb-2">CROSS-PACKAGE DEPENDENCIES</div>
          <div className="rounded-xl bg-[#0a0a0c] ring-1 ring-white/8 p-4 text-[12px] font-mono">
            <div className="space-y-1.5 text-white/75">
              <div><code className="text-emerald-300">lua-aegis-bot</code> → <code className="text-violet-300">lua-aegis</code> · HTTP <code className="text-white/55">/api/v3/{'{keys,projects,accounts}'}/*</code> · Bearer auth</div>
              <div><code className="text-sky-300">lua-aegis-user-bot</code> → <code className="text-violet-300">lua-aegis</code> · HTTP <code className="text-white/55">/api/v3/projects/*</code> · Bearer auth</div>
              <div><code className="text-sky-300">lua-aegis-user-bot</code> → <code className="text-amber-300">Supabase</code> · direct read for guild_config / panel state (separate from lua-aegis DB read path)</div>
              <div><code className="text-violet-300">lua-aegis</code> → <code className="text-amber-300">Supabase</code> · primary DB writer</div>
              <div><code className="text-violet-300">lua-aegis</code> → <code className="text-rose-300">Discord</code> · OAuth callback + JIT profile fetcher (bot token round-robin)</div>
            </div>
          </div>
        </section>


      </div>
    </div>
  )
}