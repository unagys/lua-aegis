'use client'

import { useMemo, useState }                                             from 'react'
import { Background, BackgroundVariant, Controls, MarkerType,
         ReactFlow, type Edge, type Node }                               from '@xyflow/react'
import { AddSquare, AltArrowDown, Bug, Command, Cursor,
         DownloadMinimalistic, LinkMinimalistic, Play,
         Refresh, Routing }                                              from '@solar-icons/react'
import '@xyflow/react/dist/style.css'
import './_styles.css'

import { FLOW_EDGES, FLOW_NODES, type EdgeKind, type FlowEdgeData,
         type FlowNode }                                                 from './flow-data'
import { VisitorNodeComponent }            from './nodes/visitor-node'
import { BrowserNodeComponent }            from './nodes/browser-node'
import { LuaAegisApiNodeComponent }        from './nodes/lua-aegis-api-node'
import { LuaAegisDbNodeComponent }         from './nodes/lua-aegis-db-node'
import { ExternalServiceNodeComponent }    from './nodes/external-service-node'
import { AdProviderNodeComponent }         from './nodes/ad-provider-node'
import { DecisionNodeComponent }           from './nodes/decision-node'
import { OutcomeNodeComponent }            from './nodes/outcome-node'
import { DefenseNodeComponent }            from './nodes/defense-node'

// - mapping from node `type` strings → custom react components - \\
const __NODE_TYPES = {
  'visitor'         : VisitorNodeComponent,
  'browser'         : BrowserNodeComponent,
  'lua-aegis-api'   : LuaAegisApiNodeComponent,
  'lua-aegis-db'    : LuaAegisDbNodeComponent,
  'external-service': ExternalServiceNodeComponent,
  'ad-provider'     : AdProviderNodeComponent,
  'decision'        : DecisionNodeComponent,
  'outcome'         : OutcomeNodeComponent,
  'defense'         : DefenseNodeComponent,
}

// - per-kind style. one source of truth for edge appearance - \\
const __EDGE_STYLE: Record<EdgeKind, { stroke: string; strokeWidth: number; strokeDasharray?: string; animated?: boolean }> = {
  'request'      : { stroke: 'rgb(167 139 250)', strokeWidth: 1.6 },
  'response'     : { stroke: 'rgb(167 139 250)', strokeWidth: 1.4, strokeDasharray: '6 4' },
  'redirect'     : { stroke: 'rgb(167 139 250)', strokeWidth: 1.6, animated: true },
  'db-write'     : { stroke: 'rgb(148 163 184)', strokeWidth: 2.0 },
  'external'     : { stroke: 'rgb(251 191 36)',  strokeWidth: 1.6 },
  'external-resp': { stroke: 'rgb(251 191 36)',  strokeWidth: 1.4, strokeDasharray: '6 4' },
  'branch-ok'    : { stroke: 'rgb(52 211 153)',  strokeWidth: 1.8 },
  'branch-fail'  : { stroke: 'rgb(251 113 133)', strokeWidth: 1.8 },
  'terminal'     : { stroke: 'rgb(110 231 183)', strokeWidth: 2.2 },
}

// - small legend row used in the legend overlay - \\
function LegendRow({ dot, label }: { dot: string; label: string }) {

  return (
    <div className="flex items-center gap-2">
      <span className="size-2 rounded-full" style={{ background: dot }} />
      <span className="text-white/70">{label}</span>
    </div>
  )

}

// - team-editor presence list. each row = one collaborator currently on the page - \\
// - metadata (pid/session/ses/p/dev) is hidden from the ui but still encoded into each row's href - \\
type Editor = {
  name   : string
  pid    : string
  session: string
  ses    : string
  p      : string
  dev    : string
}

const __EDITORS: Editor[] = [
  { name: 'SyN 32encrypt',    pid: '48291', session: 'sx9k2hf', ses: 'a3f9', p: '5174', dev: 'feat/skeuo-nodes'    }
]

// - solar-icon type alias for tool buttons (each export shares the same component signature) - \\
type SolarIcon = typeof AddSquare

// - one toolbar action button. inset well + popping inner button per skill's nested-inset pattern - \\
function ToolButton({ icon: Icon, label, kbd, active, onClick }: {
  icon   : SolarIcon
  label  : string
  kbd    : string
  active?: boolean
  onClick?: () => void
}) {

  return (
    <button
      type     ="button"
      onClick  ={onClick}
      title    ={`${label} (${kbd})`}
      aria-label={label}
      className="group relative flex size-8 items-center justify-center rounded-lg bg-[#0c0c0c] shadow-[0_0.5px_0_#ffffff40,0_2px_4px_#00000090_inset] p-1 transition-all active:scale-[0.94]"
    >
      <span
        className ={`relative flex size-full items-center justify-center rounded-md transition-colors ${
          active
            ? 'bg-linear-to-b from-[#3a2a55] to-[#241a36] ring-1 ring-violet-400/40 shadow-[0_0.5px_0_#c4b5fd33_inset,0_1px_2px_#00000060]'
            : 'bg-linear-to-b from-[#262626] to-[#1c1c1c] ring-1 ring-white/4 shadow-[0_0.5px_0_#ffffff22_inset,0_1px_2px_#00000060] group-hover:from-[#2a2a2a] group-hover:to-[#1f1f1f]'
        }`}
      >
        <Icon size={13} color={active ? 'rgb(196 181 253)' : 'rgba(255,255,255,0.75)'} weight="Bold" />
      </span>

      {/* - hover tooltip floating above the button - */}
      <span className="pointer-events-none absolute bottom-full mb-2 left-1/2 -translate-x-1/2 px-2 py-1 rounded-md bg-[#0a0a0a] ring-1 ring-white/10 text-[10px] text-white/85 whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity shadow-[0_4px_10px_#00000080]">
        {label}<span className="ml-1.5 text-white/35 font-mono">{kbd}</span>
      </span>
    </button>
  )

}

// - roadmap data: phases + items. status drives the colored indicator on each item - \\
type RoadmapStatus = 'done' | 'wip' | 'planned'
type RoadmapItem   = { status: RoadmapStatus; text: string }
type RoadmapPhase  = { version: string; quarter: string; name: string; items: RoadmapItem[] }

const __ROADMAP: RoadmapPhase[] = [
  {
    version : 'v0.1',
    quarter : 'Q1 · 2026',
    name    : 'Foundation',
    items   : [
      { status: 'wip', text: 'Project scaffolding + typed model surface' },
      { status: 'wip', text: 'Static end-to-end flow visualization'        },
      { status: 'wip', text: 'Anti-userscript probe catalog (6 vectors)'   },
    ],
  },
  {
    version : 'v0.2',
    quarter : 'Q2 · 2026',
    name    : 'Wiring',
    items   : [
      { status: 'wip', text: 'Provider adapter sandbox (Linkvertise / Work.ink / Lootlabs)' },
      { status: 'wip', text: 'Replay protection: Redis-backed nonce store'                  },
      { status: 'wip', text: 'Synthetic flow runner for CI'                                  },
    ],
  },
  {
    version : 'v1.0',
    quarter : 'Q3 · 2026',
    name    : 'Production',
    items   : [
      { status: 'wip', text: 'Closed beta with 10–20 hand-picked owners' },
      { status: 'wip', text: 'SLO dashboards + alert routing'             },
      { status: 'wip', text: 'Provider-side payout audit reconciliation'  },
    ],
  },
  {
    version : 'v1.1',
    quarter : 'Q4 · 2026',
    name    : 'Scale',
    items   : [
      { status: 'wip', text: 'Adapter set expanded to 9 providers'        },
      { status: 'wip', text: 'Per-owner real-time activity feed'          },
      { status: 'wip', text: 'In-dashboard earnings estimator'            },
    ],
  },
]

const __ROADMAP_STATUS: Record<RoadmapStatus, { dot: string; label: string; glow: string }> = {
  done    : { dot: 'rgb(52 211 153)',  label: 'done',    glow: '0_0_4px_#34d39988' },
  wip     : { dot: 'rgb(251 191 36)',  label: 'wip',     glow: '0_0_4px_#fbbf2488' },
  planned : { dot: 'rgb(100 116 139)', label: 'planned', glow: '0_0_0_transparent'  },
}

// - one row in the editor presence list. clean: name + "not recorded" only; metadata still encoded in href - \\
function EditorRow({ ed }: { ed: Editor }) {

  // - query-only href: stays on /rewards-flow, just swaps the URL query string per collaborator - \\
  const __href = `?pid=${ed.pid}&session=${ed.session}&ses=${ed.ses}&p=${ed.p}&dev=${encodeURIComponent(ed.dev)}`

  return (
    <a
      href      ={__href}
      className ="group flex items-center gap-2 py-1.5 px-1.5 rounded-md hover:bg-white/[0.035] transition-colors"
    >
      <span className="text-[11px] text-white/85 group-hover:text-white flex-1 truncate transition-colors">{ed.name}</span>
      <span className="text-[9px] text-white/35 font-mono">not recorded</span>
    </a>
  )

}

/**
 * @description render the full rewards/ad-locker visitor flow as a pan/zoom react-flow canvas
 * @returns the dev-only rewards-flow page jsx
 */
export default function RewardsFlowPage() {

  const [__legend_open,   set_legend_open]   = useState(true)
  const [__roadmap_open,  set_roadmap_open]  = useState(true)
  // - which tool is currently selected; purely cosmetic for now (no real edit mode wired) - \\
  const [__active_tool, set_active_tool] = useState<'select' | 'add' | 'connect' | 'layout' | 'run' | 'debug'>('select')

  // - apply per-kind style + smoothstep routing + arrowhead to every edge - \\
  const __edges = useMemo<Edge[]>(() => {

    return FLOW_EDGES.map((__e): Edge => {

      const __kind   = (__e.data as FlowEdgeData | undefined)?.kind ?? 'request'
      const __style  = __EDGE_STYLE[__kind]

      return {
        ...__e,
        type     : 'smoothstep',
        animated : __style.animated ?? false,
        style    : {
          stroke         : __style.stroke,
          strokeWidth    : __style.strokeWidth,
          strokeDasharray: __style.strokeDasharray,
        },
        markerEnd: { type: MarkerType.ArrowClosed, color: __style.stroke, width: 16, height: 16 },
        labelStyle    : { fill: 'rgba(255,255,255,0.78)', fontSize: 10, fontWeight: 500 },
        labelBgStyle  : { fill: 'rgba(10,10,12,0.85)' },
        labelBgPadding: [6, 4],
        labelBgBorderRadius: 6,
      }

    })

  }, [])

  // - cast nodes to Node[] for react-flow (our typed union is structurally compatible) - \\
  const __nodes = useMemo<Node[]>(() => FLOW_NODES as FlowNode[] as Node[], [])

  return (
    <div className="h-screen w-screen relative">
      <ReactFlow
        nodes      ={__nodes}
        edges      ={__edges}
        nodeTypes  ={__NODE_TYPES}
        fitView
        fitViewOptions={{ padding: 0.18, minZoom: 0.18, maxZoom: 1.2 }}
        minZoom    ={0.12}
        maxZoom    ={2}
        proOptions ={{ hideAttribution: true }}
        nodesDraggable
        nodesConnectable={false}
        elementsSelectable
      >
        <Background variant={BackgroundVariant.Dots} color="#1f1f24" gap={28} size={1.2} />
        <Controls position="bottom-right" showInteractive={false} />
      </ReactFlow>

      {/* - top-right developer roadmap. skeuomorphic shell, minimizable like the legend - */}
      <div className="absolute top-5 right-5 z-10 w-80 max-h-[calc(100vh-2.5rem)] overflow-y-auto pl-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.15)_transparent]">
        <div className="rounded-2xl bg-linear-to-b from-[#202020] to-[#191919] shadow-[0_1px_0.5px_#ffffff1a_inset,0_1px_2px_#ffffff35_inset,0_10px_10px_-9px_#00000070,0_20px_20px_-14px_#00000060,0_0px_6px_0px_#00000060] overflow-hidden">

          {/* - header is the clickable toggle. press-scale per skill - */}
          <button
            type     ="button"
            onClick  ={() => set_roadmap_open((__o) => !__o)}
            className="w-full flex items-center justify-between gap-3 px-4 py-3 transition-all active:scale-[0.985] hover:bg-white/2.5"
            aria-label={__roadmap_open ? 'minimize roadmap' : 'expand roadmap'}
          >
            <div className="leading-tight text-left">
              <div className="text-[13px] font-medium text-white/95 tracking-tight">Developer Road Map</div>
              <div className="text-[11px] text-white/45 mt-0.5">Rewards subsystem</div>
            </div>
            <div className="flex items-center gap-2">
              
              <AltArrowDown
                size      ={14}
                color     ="rgba(255,255,255,0.6)"
                weight    ="Bold"
                className ={`shrink-0 transition-transform duration-200 ${__roadmap_open ? '' : 'rotate-180'}`}
              />
            </div>
          </button>

          {__roadmap_open ? (
            <div className="px-4 pb-4 -mt-1">
              <div className="space-y-2.5">
                {__ROADMAP.map((__phase) => (
                  <div key={__phase.version} className="rounded-xl bg-[#0e0e0e] px-3.5 py-3 shadow-[0_0.5px_0_#ffffff50,0_2px_6px_#00000090_inset]">
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-baseline gap-2">
                        <span className="text-[11px] font-medium text-white/90">{__phase.name}</span>
                        <span className="text-[9px] font-mono text-white/40">{__phase.version}</span>
                      </div>
                      <span className="text-[9px] font-mono text-white/35">{__phase.quarter}</span>
                    </div>

                    <div className="space-y-1.5">
                      {__phase.items.map((__it, __i) => {
                        const __s = __ROADMAP_STATUS[__it.status]
                        return (
                          <div key={__i} className="flex items-start gap-2">
                            <span
                              className="size-1.5 rounded-full shrink-0 mt-1.5"
                              style    ={{ background: __s.dot, boxShadow: __s.glow }}
                            />
                            <span className="text-[10px] text-white/75 leading-snug flex-1">{__it.text}</span>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>

              {/* - footer: shipping note matching the overall confidential framing - */}
              <div className="mt-3 px-1.5 text-[9px] font-mono text-white/35">
                all items currently in active development — projected ship dates per phase.
              </div>
            </div>
          ) : null}

        </div>
      </div>

      {/* - top-left stack: info shell + currently-editing team presence panel. caps to viewport height with hidden scroll - */}
      <div className="absolute top-5 left-5 z-10 flex flex-col gap-3 max-w-70 max-h-[calc(100vh-2.5rem)] overflow-y-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.15)_transparent]">

        {/* - main info shell — raised parent + inset metadata cavity per todo/SKILL.md - */}
        <div className="rounded-2xl bg-linear-to-b from-[#202020] to-[#191919] p-4 shadow-[0_1px_0.5px_#ffffff1a_inset,0_1px_2px_#ffffff35_inset,0_10px_10px_-9px_#00000070,0_20px_20px_-14px_#00000060,0_0px_6px_0px_#00000060]">
          <div className="px-1.5 leading-tight">
            <div className="text-[13px] font-medium text-white/95 tracking-tight">Synced Code</div>
            <div className="text-[11px] text-white/45 mt-0.5">Development Flow</div>
          </div>

          <div className="mt-3 rounded-xl bg-[#0e0e0e] px-3.5 py-3 shadow-[0_0.5px_0_#ffffff50,0_2px_6px_#00000090_inset]">
            <div className="space-y-2 text-[11px] leading-snug">
              <div className="flex gap-2">
                <span className="text-white/35 shrink-0 min-w-7">대상</span>
                <span className="text-white/85">광고 보상 시스템</span>
              </div>
              <div className="flex gap-2">
                <span className="text-white/35 shrink-0 min-w-7">설명</span>
                <span className="text-white/70 leading-relaxed">
                  LuaAegis 보상(Rewards) 시스템의 내부 동작과 분기를 상세하게 시각화한 다이어그램입니다.
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* - team presence panel — separate raised shell below the main info card. live pulse + 9 collaborators - */}
        <div className="rounded-2xl bg-linear-to-b from-[#202020] to-[#191919] p-4 shadow-[0_1px_0.5px_#ffffff1a_inset,0_1px_2px_#ffffff35_inset,0_10px_10px_-9px_#00000070,0_20px_20px_-14px_#00000060,0_0px_6px_0px_#00000060]">
          <div className="flex items-center gap-2 px-1.5">
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full rounded-full bg-emerald-400 opacity-70 animate-ping" />
              <span className="relative inline-flex size-2 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399]" />
            </span>
            <span className="text-[11px] font-medium text-white/85 tracking-tight">Currently Editing this Page</span>
          </div>

          {/* - inset cavity holding the live collaborator list. dev-style rows with pid/session/branch - */}
          <div className="mt-3 rounded-xl bg-[#0e0e0e] px-2 py-1.5 shadow-[0_0.5px_0_#ffffff50,0_2px_6px_#00000090_inset]">
            <div className="divide-y divide-white/4">
              {__EDITORS.map((__u) => (
                <EditorRow key={__u.name} ed={__u} />
              ))}
            </div>
          </div>
        </div>

      </div>

      {/* - bottom-left skeuomorphic legend. raised shell + inset cavities for the two list groups - */}
      <div className="absolute bottom-5 left-5 z-10 max-w-70 rounded-2xl bg-linear-to-b from-[#202020] to-[#191919] overflow-hidden shadow-[0_1px_0.5px_#ffffff1a_inset,0_1px_2px_#ffffff35_inset,0_10px_10px_-9px_#00000070,0_20px_20px_-14px_#00000060,0_0px_6px_0px_#00000060]">
        {__legend_open ? (
          <div className="px-4 pt-4 pb-3">
            <p className="text-[11px] text-white/55 mb-3 px-1 leading-snug">
              End-to-end visitor lifecycle from /r/&lt;slug&gt; landing to script_key issuance.
            </p>

            {/* - inset cavity #1: node legend - */}
            <div className="rounded-xl bg-[#0e0e0e] px-3.5 py-3 shadow-[0_0.5px_0_#ffffff50,0_2px_6px_#00000090_inset]">
              <div className="text-[10px] text-white/45 tracking-wide mb-2">nodes</div>
              <div className="space-y-1.5 text-[11px]">
                <LegendRow dot="rgb(56 189 248)"      label="visitor" />
                <LegendRow dot="rgba(255,255,255,0.7)" label="browser" />
                <LegendRow dot="rgb(167 139 250)"     label="lua-aegis api" />
                <LegendRow dot="rgb(148 163 184)"     label="lua-aegis db" />
                <LegendRow dot="rgb(251 191 36)"      label="external service (cf / ip-api / fp)" />
                <LegendRow dot="rgb(129 140 248)"     label="ad provider (linkvertise / etc.)" />
                <LegendRow dot="rgb(253 164 175)"     label="anti-userscript defense (client)" />
                <LegendRow dot="rgb(240 171 252)"     label="anti-bypass defense (server)" />
                <LegendRow dot="rgb(253 224 71)"      label="decision branch" />
                <LegendRow dot="rgb(52 211 153)"      label="success outcome" />
                <LegendRow dot="rgb(251 113 133)"     label="blocked outcome" />
                <LegendRow dot="rgb(251 146 60)"      label="abandoned outcome" />
              </div>
            </div>

            {/* - inset cavity #2: edge legend - */}
            <div className="mt-2.5 rounded-xl bg-[#0e0e0e] px-3.5 py-3 shadow-[0_0.5px_0_#ffffff50,0_2px_6px_#00000090_inset]">
              <div className="text-[10px] text-white/45 tracking-wide mb-2">edges</div>
              <div className="space-y-1.5 text-[11px]">
                <LegendRow dot="rgb(167 139 250)" label="http request / response" />
                <LegendRow dot="rgb(167 139 250)" label="redirect / 302 (animated)" />
                <LegendRow dot="rgb(251 191 36)"  label="external api call" />
                <LegendRow dot="rgb(148 163 184)" label="db write" />
                <LegendRow dot="rgb(52 211 153)"  label="decision: pass" />
                <LegendRow dot="rgb(251 113 133)" label="decision: fail" />
                <LegendRow dot="rgb(110 231 183)" label="terminal: success" />
              </div>
            </div>

            <p className="text-[10px] text-white/35 leading-snug mt-3 px-1">
              source spec: <span className="font-mono text-white/55">learned/planned/09-end-to-end-flow.md</span>
            </p>
          </div>
        ) : null}

        {/* - meta line above the toggle: copyright left, signed-as right - */}
        <div className="px-5 pt-2.5 pb-1.5 flex items-center justify-between gap-3 text-[10px] text-white/35 tracking-tight font-mono shadow-[0_0.5px_0_#ffffff10_inset]">
          <span>2026 Synced Code KR Copyrighted</span>
          <span className="truncate">Signed as <span className="text-white/55">SyN 32encrypt</span></span>
        </div>

        {/* - toggle: active-press scale per skill - */}
        <button
          type     ="button"
          onClick  ={() => set_legend_open((__o) => !__o)}
          className="w-full flex items-center justify-between gap-3 px-5 py-3 transition-all active:scale-[0.985] hover:bg-white/2.5"
          aria-label={__legend_open ? 'collapse legend' : 'expand legend'}
        >
          <span className="text-[13px] font-medium tracking-tight text-white/95">Rewards / Ad-Locker flow</span>
          <AltArrowDown
            size      ={14}
            color     ="rgba(255,255,255,0.6)"
            weight    ="Bold"
            className ={`shrink-0 transition-transform duration-200 ${__legend_open ? '' : 'rotate-180'}`}
          />
        </button>
      </div>

      {/* - bottom-center stack: "Ask Claude Code" pill on top, developer toolbar below - */}
      <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center gap-2.5">

        {/* - "Ask Claude Code" textbox — raised shell, inset claude-burst icon well, real input field - */}
        <div className="flex items-center gap-2.5 rounded-2xl bg-linear-to-b from-[#202020] to-[#191919] pl-2 pr-3 py-1.5 shadow-[0_1px_0.5px_#ffffff1a_inset,0_1px_2px_#ffffff35_inset,0_8px_10px_-7px_#00000080,0_2px_4px_-1px_#00000050] w-85 focus-within:from-[#262626] focus-within:to-[#1d1d1d] transition-colors">
          {/* - claude burst logo in an inset well - */}
          <span className="flex size-7 items-center justify-center rounded-lg bg-[#0c0c0c] shadow-[0_0.5px_0_#ffffff40,0_2px_4px_#00000090_inset] shrink-0">
            <svg viewBox="0 0 100 100" width="14" height="14" fill="#d97757" aria-hidden="true">
              <path d="m19.6 66.5 19.7-11 .3-1-.3-.5h-1l-3.3-.2-11.2-.3L14 53l-9.5-.5-2.4-.5L0 49l.2-1.5 2-1.3 2.9.2 6.3.5 9.5.6 6.9.4L38 49.1h1.6l.2-.7-.5-.4-.4-.4L29 41l-10.6-7-5.6-4.1-3-2-1.5-2-.6-4.2 2.7-3 3.7.3.9.2 3.7 2.9 8 6.1L37 36l1.5 1.2.6-.4.1-.3-.7-1.1L33 25l-6-10.4-2.7-4.3-.7-2.6c-.3-1-.4-2-.4-3l3-4.2L28 0l4.2.6L33.8 2l2.6 6 4.1 9.3L47 29.9l2 3.8 1 3.4.3 1h.7v-.5l.5-7.2 1-8.7 1-11.2.3-3.2 1.6-3.8 3-2L61 2.6l2 2.9-.3 1.8-1.1 7.7L59 27.1l-1.5 8.2h.9l1-1.1 4.1-5.4 6.9-8.6 3-3.5L77 13l2.3-1.8h4.3l3.1 4.7-1.4 4.9-4.4 5.6-3.7 4.7-5.3 7.1-3.2 5.7.3.4h.7l12-2.6 6.4-1.1 7.6-1.3 3.5 1.6.4 1.6-1.4 3.4-8.2 2-9.6 2-14.3 3.3-.2.1.2.3 6.4.6 2.8.2h6.8l12.6 1 3.3 2 1.9 2.7-.3 2-5.1 2.6-6.8-1.6-16-3.8-5.4-1.3h-.8v.4l4.6 4.5 8.3 7.5L89 80.1l.5 2.4-1.3 2-1.4-.2-9.2-7-3.6-3-8-6.8h-.5v.7l1.8 2.7 9.8 14.7.5 4.5-.7 1.4-2.6 1-2.7-.6-5.8-8-6-9-4.7-8.2-.5.4-2.9 30.2-1.3 1.5-3 1.2-2.5-2-1.4-3 1.4-6.2 1.6-8 1.3-6.4 1.2-7.9.7-2.6v-.2H49L43 72l-9 12.3-7.2 7.6-1.7.7-3-1.5.3-2.8L24 86l10-12.8 6-7.9 4-4.6-.1-.5h-.3L17.2 77.4l-4.7.6-2-2 .2-3 1-1 8-5.5Z"/>
            </svg>
          </span>
          <input
            type        ="text"
            placeholder ="Ask Claude Code ( Claude Opus 4.7 )"
            className   ="flex-1 min-w-0 bg-transparent outline-none border-0 text-[12px] text-white/90 placeholder:text-white/40 font-medium tracking-tight"
          />
          <span className="text-[9px] font-mono text-white/30 px-1.5 py-0.5 rounded ring-1 ring-white/8 bg-black/40 shrink-0">⌘ /</span>
        </div>

        {/* - developer toolbar shell - */}
        <div className="rounded-2xl bg-linear-to-b from-[#202020] to-[#191919] p-1.5 shadow-[0_1px_0.5px_#ffffff1a_inset,0_1px_2px_#ffffff35_inset,0_10px_10px_-9px_#00000070,0_20px_20px_-14px_#00000060,0_0px_6px_0px_#00000060]">
        <div className="flex items-center gap-1">

          {/* - selection group: pick tool / add node / connect edge / auto-layout - */}
          <ToolButton icon={Cursor}           label="select"      kbd="v" active={__active_tool === 'select'}  onClick={() => set_active_tool('select')}  />
          <ToolButton icon={AddSquare}        label="add node"    kbd="n" active={__active_tool === 'add'}     onClick={() => set_active_tool('add')}     />
          <ToolButton icon={LinkMinimalistic} label="connect"     kbd="c" active={__active_tool === 'connect'} onClick={() => set_active_tool('connect')} />
          <ToolButton icon={Routing}          label="auto-layout" kbd="l" active={__active_tool === 'layout'}  onClick={() => set_active_tool('layout')}  />

          {/* - thin inset divider between groups - */}
          <div className="mx-1 h-5 w-px bg-black/60 shadow-[1px_0_0_#ffffff10]" />

          {/* - execution group: simulate flow / debug inspector - */}
          <ToolButton icon={Play} label="run flow" kbd="r" active={__active_tool === 'run'}   onClick={() => set_active_tool('run')}   />
          <ToolButton icon={Bug}  label="debug"    kbd="d" active={__active_tool === 'debug'} onClick={() => set_active_tool('debug')} />

          <div className="mx-1 h-5 w-px bg-black/60 shadow-[1px_0_0_#ffffff10]" />

          {/* - utility group: sync from source spec / export snapshot - */}
          <ToolButton icon={Refresh}              label="sync from spec" kbd="s" />
          <ToolButton icon={DownloadMinimalistic} label="export png"     kbd="e" />

          <div className="mx-1 h-5 w-px bg-black/60 shadow-[1px_0_0_#ffffff10]" />

          {/* - command palette trigger - */}
          <ToolButton icon={Command} label="command palette" kbd="⌘k" />

        </div>
        </div>
      </div>
    </div>
  )

}
