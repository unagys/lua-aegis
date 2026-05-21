'use client'

import Link from 'next/link'
import { AltArrowLeft, Routing, ShieldCheck, Lock, Bolt } from '@solar-icons/react'
import { DevFlowCanvas } from '../_shared/canvas'
import { WHITELIST_NODES, WHITELIST_EDGES } from './flow-data'

// - Whitelist (v9 script execution) flow: React Flow visualization + text walkthrough. - \\

function Phase({
  num, title, endpoint, color, children,
}: {
  num     : string
  title   : string
  endpoint?: string
  color   : 'violet' | 'emerald' | 'sky' | 'amber' | 'rose'
  children: React.ReactNode
}) {
  const accent = {
    violet : 'text-violet-300/70',
    emerald: 'text-emerald-300/70',
    sky    : 'text-sky-300/70',
    amber  : 'text-amber-300/70',
    rose   : 'text-rose-300/70',
  }[color]
  return (
    <section className="mt-10">
      <div className={`text-[10px] font-mono uppercase tracking-widest ${accent} mb-1`}>PHASE {num}</div>
      <h2 className="text-xl font-semibold text-white">{title}</h2>
      {endpoint && (
        <code className="text-[11px] font-mono text-white/55">{endpoint}</code>
      )}
      <div className="mt-3 text-[13px] text-white/75 leading-relaxed space-y-3">{children}</div>
    </section>
  )
}

function Step({ icon: Icon, title, children }: { icon: typeof Routing; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-linear-to-b from-[#161618] to-[#0e0e10] p-4 ring-1 ring-white/8">
      <div className="flex items-center gap-2 mb-2">
        <Icon size={14} weight="Bold" color="rgb(196 181 253)" />
        <span className="text-[13px] text-white font-medium">{title}</span>
      </div>
      <div className="text-[12px] text-white/70 leading-relaxed">{children}</div>
    </div>
  )
}

export default function WhitelistFlowPage() {
  return (
    <div className="pt-8 pb-16 px-6 md:px-10 lg:px-14">
      <div className="max-w-4xl mx-auto">

        <Link href="/development" className="inline-flex items-center gap-1 text-[12px] text-white/55 hover:text-white/85 mb-6">
          <AltArrowLeft size={14} weight="Bold" /> dev hub
        </Link>

        <h1 className="text-3xl font-semibold tracking-tight text-white">Whitelist Flow</h1>
        <p className="text-[14px] text-white/65 mt-2 leading-relaxed">
          The v9 script execution path. From "Roblox player runs the loader" to "encrypted
          script delivered + heartbeat loop established". Each phase shown below the
          flow.
        </p>

        <div className="mt-8">
          <DevFlowCanvas nodes={WHITELIST_NODES} edges={WHITELIST_EDGES} height={680} />
        </div>

        <div className="mt-6 rounded-xl bg-violet-500/8 ring-1 ring-violet-400/20 p-4">
          <div className="text-[12px] text-white/80 leading-relaxed">
            <strong className="text-white">Pre-condition:</strong> player already has a valid{' '}
            <code className="font-mono text-violet-300">user_key</code> (issued via Discord bot{' '}
            <code className="font-mono text-violet-300">/whitelist add</code>, redeem code, OR
            via a reward flow → <Link href="/development/rewards-flow" className="text-violet-300 underline">/r/&lt;slug&gt;/finish</Link>).
          </div>
        </div>

        <Phase num="01" title="Loader fetch" endpoint="GET /scripts/v4/loaders/<script_uuid>.lua" color="violet">
          <Step icon={Routing} title="Player executes loader">
            Player joins Roblox game → script <code className="font-mono text-white/85">game:HttpGet()</code> calls our
            loader endpoint with their script's UUID. UA-gated via{' '}
            <code className="font-mono text-white/85">__loader_allowed_ua_patterns</code> (Roblox + executor allowlist).
            Browsers get rewritten to <code className="font-mono text-white/85">/forbidden</code>.
          </Step>
          <Step icon={Routing} title="loader.lua + supporting modules">
            Response contains the obfuscated loader + URLs for{' '}
            <code className="font-mono text-white/85">/scripts/v4/req/luaegisinit.luau</code> and{' '}
            <code className="font-mono text-white/85">/scripts/v4/req/_ui.message.luau</code> (CF-CACHED, 1 hour TTL).
            Loader contains baked-in <code className="font-mono text-white/85">APP_URL</code> + bsdata HMAC key.
          </Step>
        </Phase>

        <Phase num="02" title="Preload bootstrap" endpoint="GET /api/v9/pl?s=<encrypted>" color="sky">
          <Step icon={Lock} title="bsdata payload">
            Loader builds an encrypted <code className="font-mono text-white/85">bsdata</code> payload (script_uuid + seed + build_ts).
            Server HMAC-validates against bsdata-master-v1 derived from BOOTSTRAP_SECRET.
          </Step>
          <Step icon={Bolt} title="Preload nonce (Redis)">
            <code className="font-mono text-white/85">v9pl:&lt;script_uuid&gt;:&lt;seed&gt;:&lt;build_ts&gt;</code> consumed via Redis SETNX EX
            (round 5). Replay = 401.
          </Step>
          <Step icon={Routing} title="Returns AK1+envelope key">
            Per-session derived key used for AK1 encryption of subsequent auth requests.
          </Step>
        </Phase>

        <Phase num="03" title="Auth init" endpoint="GET /api/v9/auth/init?t=&k=" color="emerald">
          <Step icon={ShieldCheck} title="script_by_id (cached)">
            Redis <code className="font-mono text-white/85">script:id:&lt;uuid&gt;</code> hit (1h TTL, round 8). Returns project_id +
            file_path + status. PG fallback when Redis down.
          </Step>
          <Step icon={ShieldCheck} title="banned_hwid_check">
            <code className="font-mono text-white/85">project_banned_hwids</code> lookup on (project_id, hwid_hash). Partial
            index, fast.
          </Step>
          <Step icon={ShieldCheck} title="resolve_key">
            <ul className="list-disc list-inside space-y-1 mt-1">
              <li>Look up <code className="font-mono text-white/85">users</code> by (project_id, user_key). Already-claimed → use existing row.</li>
              <li>If unclaimed → check <code className="font-mono text-white/85">unused_keys</code>, promote to users (first-time claim).</li>
              <li>If reward-issued key (<code className="font-mono text-white/85">reward_id IS NOT NULL</code>) → fingerprint stays null on first hit, status='no_hwid'.</li>
            </ul>
          </Step>
          <Step icon={Lock} title="Session create + nonce">
            INSERT <code className="font-mono text-white/85">sessions</code> row (pre-auth, 30s TTL). Redis nonce consumed.
          </Step>
          <Step icon={Routing} title="Discord profile (JIT)">
            <code className="font-mono text-white/85">resolve_or_fetch_discord_profile()</code> — 24h in-memory LRU + DB +
            negative cache (1h). Discord API call only on cold miss.
          </Step>
        </Phase>

        <Phase num="04" title="Auth start (HWID binding)" endpoint="GET /api/v9/auth/start/<session_id>?t=&i=" color="amber">
          <Step icon={ShieldCheck} title="HWID + IP binding stamp">
            <code className="font-mono text-white/85">sessions.bound_ip_hash + bound_hwid_hash + bound_executor</code> written
            to top-level columns (immutable from /actions, only mutable here at start).
          </Step>
          <Step icon={ShieldCheck} title="Mark started + extend TTL">
            <code className="font-mono text-white/85">sessions.started=true, executions=1, expires_at = now + 5min</code>.
            Session row eagerly seeded to Redis cache (round 6).
          </Step>
          <Step icon={Bolt} title="ws_token issued">
            Random token written to <code className="font-mono text-white/85">sessions.metadata.ws_token</code>. Loader uses
            it for the WebSocket upgrade at the end.
          </Step>
        </Phase>

        <Phase num="05" title="Script serve + WebSocket live loop" endpoint="GET /api/v9/script/<session_id> + WS /ws/session/<uuid>" color="rose">
          <Step icon={Bolt} title="Script blob delivery">
            R2 fetch of <code className="font-mono text-white/85">obfuscated_file_path</code> (or wrapped fallback).
            Wrapped in AK1+envelope encryption with per-session key. Audit log INSERTed to{' '}
            <code className="font-mono text-white/85">activity</code> (24h retention).
          </Step>
          <Step icon={Routing} title="Heartbeat every 30s">
            <code className="font-mono text-white/85">GET /api/v9/heartbeat?session_id=&t=</code>. Verifies (ip_hash, hwid_hash)
            still matches binding. Refreshes <code className="font-mono text-white/85">sessions.expires_at</code> via Redis
            atomic EXPIRE (round 6) — ZERO PG roundtrip on cache hit. Drains queued{' '}
            <code className="font-mono text-white/85">script_outbound_messages</code>.
          </Step>
          <Step icon={ShieldCheck} title="WebSocket upgrade">
            <code className="font-mono text-white/85">ws://server/ws/session/&lt;uuid&gt;?token=&lt;ws_token&gt;</code>. Gated by
            ws_token match. server.ts handler accepts, registers in registry, pumps queued
            outbound messages. Replaces HTTP heartbeat polling while alive.
          </Step>
          <Step icon={Routing} title="Tamper kicks">
            HMAC fail / IP mismatch / HWID mismatch → <code className="font-mono text-white/85">v9_tamper_kick(type_code)</code>:
            force-expire session + auto-ban hwid + audit. Session cache invalidated.
            Player sees ad-hoc kick message rendered via _ui.message.luau.
          </Step>
        </Phase>

        <Phase num="06" title="Termination paths" color="rose">
          <Step icon={Routing} title="Natural TTL">
            Player closes game → no more heartbeats → <code className="font-mono text-white/85">sessions.expires_at</code> elapses
            → pg_cron purge sweeps the row.
          </Step>
          <Step icon={Routing} title="Sessionkill WS frame">
            Player removed from game (Roblox PlayerRemoving event) → loader sends{' '}
            <code className="font-mono text-white/85">sessionkill</code> WS frame → server immediately deletes session row +
            invalidates Redis cache.
          </Step>
          <Step icon={Routing} title="Owner-issued kick">
            Dashboard or bot sets <code className="font-mono text-white/85">sessions.metadata.kick_at</code>. Next heartbeat (or
            25s WS tick) sees it, enqueues toast, sends shutdown frame, force-expires.
          </Step>
        </Phase>

        <section className="mt-12 rounded-xl bg-[#0a0a0c] ring-1 ring-white/8 p-4">
          <div className="text-[10px] font-mono uppercase tracking-widest text-white/45 mb-2">RELATED</div>
          <div className="space-y-1 text-[12px] text-white/70">
            <div>→ <Link href="/development/defense-catalog" className="text-violet-300 underline">Defense Catalog</Link> · all anti-bypass probes (this flow's probes apply at reward callback time; whitelist auth has its own binding checks)</div>
            <div>→ <Link href="/development/data-model" className="text-violet-300 underline">Data Model</Link> · sessions, users, scripts, activity tables</div>
            <div>→ <Link href="/development/system-overview" className="text-violet-300 underline">System Overview</Link> · how this fits with reward flow</div>
          </div>
        </section>


      </div>
    </div>
  )
}