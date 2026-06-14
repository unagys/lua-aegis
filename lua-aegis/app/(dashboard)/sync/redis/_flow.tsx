'use client'

// - Redis cache flow diagram (operator Redis tab → Flow). a left-to-right map of how the session cache - \\
// - works: loader → v9 endpoints → cache-first read / PG-authoritative write → Redis namespaces ↔     - \\
// - Postgres, plus the WS keepalive, purge job and boot guard. live numbers thread into the nodes.     - \\
// - nodes carry explicit colors (ReactFlow resets inherited text color, so we never rely on the var).  - \\

import { ReactFlow, Background, Controls, Panel, Handle, Position, type Node, type Edge, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'

interface flow_props {
  used_mb     : number | null
  keys        : number | null
  policy      : string | null
  aof         : boolean | null
  ttl_extend_s: number
  active      : number | null
  preauth     : number | null
  ws_active   : number | null
  http_active : number | null
}

interface flow_node_data extends Record<string, unknown> {
  title : string
  sub  ?: string
  lines?: string[]
  accent: string
}

interface lane_node_data extends Record<string, unknown> { label: string }

// - softened palette (less neon than the raw role colors); each layer reads at a glance. - \\
const __C = {
  client: '#9b87f5',
  api   : '#5b8def',
  logic : '#34d399',
  redis : '#fb6f84',
  ns    : '#fbbf24',
  pg    : '#4dd0e1',
  ops   : '#9aa0aa',
}

const __dot = '!h-1.5 !w-1.5 !min-w-0 !rounded-full !border-0 !bg-foreground/20'

// - role-tinted card: faint accent wash + accent-tinted border, leading accent dot. NO side-stripe.   - \\
function FlowNode({ data }: NodeProps<Node<flow_node_data>>) {

  return (
    <div
      className="w-[158px] rounded-[10px] border px-3 py-2.5"
      style    ={{
        background  : `color-mix(in oklab, ${data.accent} 7%, var(--heroui-surface))`,
        borderColor : `color-mix(in oklab, ${data.accent} 24%, transparent)`,
        boxShadow   : '0 1px 2px rgba(0,0,0,0.4)',
      }}
    >
      <Handle id="t" type="target" position={Position.Top}    className={__dot} />
      <Handle id="l" type="target" position={Position.Left}   className={__dot} />
      <div className="flex items-center gap-2">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: data.accent, boxShadow: `0 0 6px ${data.accent}` }} />
        <span className="text-[12.5px] font-medium leading-none text-foreground/90">{data.title}</span>
      </div>
      {data.sub && <p className="mt-1.5 text-[10.5px] leading-snug text-foreground/40">{data.sub}</p>}
      {data.lines?.map((l, i) => (
        <p key={i} className="mt-1 text-[10.5px] leading-snug tabular-nums text-foreground/55">{l}</p>
      ))}
      <Handle id="r" type="source" position={Position.Right}  className={__dot} />
      <Handle id="b" type="source" position={Position.Bottom} className={__dot} />
    </div>
  )

}

// - column lane header. non-interactive, no handles. - \\
function LaneNode({ data }: NodeProps<Node<lane_node_data>>) {

  return (
    <div className="select-none text-[11px] font-medium text-foreground/25" style={{ letterSpacing: '0.04em' }}>
      {data.label}
    </div>
  )

}

const __node_types = { rf: FlowNode, lane: LaneNode }

const __lanes: Node<lane_node_data>[] = [
  { id: 'l0', type: 'lane', position: { x: 64,   y: -54 }, data: { label: 'Client' },    draggable: false, selectable: false },
  { id: 'l1', type: 'lane', position: { x: 304,  y: -54 }, data: { label: 'Endpoints' }, draggable: false, selectable: false },
  { id: 'l2', type: 'lane', position: { x: 568,  y: -54 }, data: { label: 'Logic' },     draggable: false, selectable: false },
  { id: 'l3', type: 'lane', position: { x: 848,  y: -54 }, data: { label: 'Cache' },     draggable: false, selectable: false },
  { id: 'l4', type: 'lane', position: { x: 1128, y: -54 }, data: { label: 'Storage' },   draggable: false, selectable: false },
]

function build_nodes(p: flow_props): Node<flow_node_data | lane_node_data>[] {

  const __n = (n: number | null): string => (n == null ? '—' : String(n))

  const __rf: Node<flow_node_data>[] = [
    { id: 'loader',   type: 'rf', position: { x: 60,   y: 232 }, data: { title: 'Loader',          sub: 'Roblox executor', accent: __C.client } },

    { id: 'init',     type: 'rf', position: { x: 300,  y: 40  }, data: { title: '/v9/init',        sub: 'auth + HWID gate', accent: __C.api } },
    { id: 'start',    type: 'rf', position: { x: 300,  y: 150 }, data: { title: '/v9/start',       sub: 'bind + ws_token',  accent: __C.api } },
    { id: 'hbws',     type: 'rf', position: { x: 300,  y: 260 }, data: { title: 'Heartbeat · WS',  sub: `${__n(p.ws_active)} live`,    accent: __C.api } },
    { id: 'hbhttp',   type: 'rf', position: { x: 300,  y: 370 }, data: { title: 'Heartbeat · HTTP', sub: `${__n(p.http_active)} polling`, accent: __C.api } },

    { id: 'sget',     type: 'rf', position: { x: 564,  y: 90  }, data: { title: 'session_get',     sub: 'cache-first read', accent: __C.logic } },
    { id: 'srefresh', type: 'rf', position: { x: 564,  y: 232 }, data: { title: 'session_refresh', sub: `PG-authoritative, +${p.ttl_extend_s}s TTL`, accent: __C.logic } },
    { id: 'wsreg',    type: 'rf', position: { x: 564,  y: 374 }, data: { title: 'ws_registry',     sub: '25s ping, extend TTL', accent: __C.logic } },

    { id: 'health',   type: 'rf', position: { x: 844,  y: 30  }, data: { title: 'redis_health',    sub: 'boot safety check', accent: __C.ops } },
    { id: 'redis',    type: 'rf', position: { x: 844,  y: 150 }, data: {
      title : 'Redis cache',
      lines : [
        `${p.used_mb == null ? '—' : p.used_mb.toFixed(1)} MB · ${__n(p.keys)} keys`,
        `${p.policy ?? '—'} · AOF ${p.aof == null ? '—' : p.aof ? 'on' : 'off'}`,
      ],
      accent: __C.redis,
    } },
    { id: 'nsess',    type: 'rf', position: { x: 844,  y: 290 }, data: { title: 'sess:row',    sub: `${__n(p.active)} active · ${__n(p.preauth)} pre-auth`, accent: __C.ns } },
    { id: 'nnonce',   type: 'rf', position: { x: 844,  y: 380 }, data: { title: 'nonce:*',     sub: 'single-use, short TTL', accent: __C.ns } },
    { id: 'nexec',    type: 'rf', position: { x: 844,  y: 470 }, data: { title: 'execlog / rl', sub: 'logs, rate-limits', accent: __C.ns } },

    { id: 'pg',       type: 'rf', position: { x: 1124, y: 150 }, data: { title: 'Postgres', sub: 'sessions, source of truth', accent: __C.pg } },
    { id: 'purge',    type: 'rf', position: { x: 1124, y: 300 }, data: { title: 'purge job', sub: 'deletes expired rows', accent: __C.ops } },
  ]

  return [...__lanes, ...__rf]

}

function edge(id: string, source: string, target: string, opts?: { label?: string; animated?: boolean; sh?: string; th?: string; dashed?: boolean; color?: string }): Edge {

  const __color = opts?.color ?? 'color-mix(in srgb, currentColor 16%, transparent)'
  return {
    id,
    source,
    target,
    sourceHandle: opts?.sh ?? 'r',
    targetHandle: opts?.th ?? 'l',
    animated    : opts?.animated ?? false,
    label       : opts?.label,
    labelShowBg : true,
    labelStyle  : { fill: 'color-mix(in srgb, currentColor 60%, transparent)', fontSize: 10, fontWeight: 500 },
    labelBgStyle: { fill: 'var(--heroui-background)', fillOpacity: 0.85 },
    labelBgPadding: [5, 2],
    labelBgBorderRadius: 4,
    style       : { stroke: __color, strokeWidth: 1.4, strokeDasharray: opts?.dashed ? '5 4' : undefined },
  }

}

const __edges: Edge[] = [
  edge('e1', 'loader', 'init'),
  edge('e2', 'loader', 'start'),
  edge('e3', 'loader', 'hbws'),
  edge('e4', 'loader', 'hbhttp'),

  edge('e5', 'init',   'sget'),
  edge('e6', 'start',  'srefresh'),
  edge('e7', 'hbhttp', 'srefresh'),
  edge('e8', 'hbws',   'wsreg'),
  edge('e9', 'wsreg',  'srefresh', { label: 'ping +TTL', animated: true, color: 'rgba(52,211,153,0.5)' }),

  edge('e10', 'sget',     'redis', { label: 'read',          animated: true, color: 'rgba(52,211,153,0.5)' }),
  edge('e11', 'srefresh', 'redis', { label: 'write +TTL',    animated: true, color: 'rgba(251,111,132,0.5)' }),
  edge('e12', 'srefresh', 'pg',    { label: 'authoritative', animated: true, color: 'rgba(77,208,225,0.5)' }),
  edge('e13', 'redis',    'pg',    { label: 'miss → seed',   dashed: true,   color: 'rgba(77,208,225,0.4)' }),

  edge('e14', 'redis', 'nsess',  { sh: 'b', th: 't', color: 'rgba(251,191,36,0.38)' }),
  edge('e15', 'redis', 'nnonce', { sh: 'b', th: 't', color: 'rgba(251,191,36,0.38)' }),
  edge('e16', 'redis', 'nexec',  { sh: 'b', th: 't', color: 'rgba(251,191,36,0.38)' }),

  edge('e17', 'purge',  'pg',    { label: 'purge expired', sh: 'l', th: 'r', dashed: true, color: 'rgba(154,160,170,0.4)' }),
  edge('e18', 'health', 'redis', { label: 'guard', sh: 'b', th: 't', dashed: true, color: 'rgba(154,160,170,0.4)' }),
]

export default function RedisFlow(props: flow_props) {

  return (
    <div className="h-[600px] overflow-hidden rounded-2xl border border-foreground/[0.06] bg-background">
      <ReactFlow
        nodes              ={build_nodes(props)}
        edges              ={__edges}
        nodeTypes          ={__node_types}
        fitView
        fitViewOptions     ={{ padding: 0.18 }}
        minZoom            ={0.35}
        maxZoom            ={1.6}
        nodesDraggable     ={false}
        nodesConnectable   ={false}
        elementsSelectable ={false}
        proOptions         ={{ hideAttribution: true }}
      >
        <Background color="color-mix(in srgb, currentColor 4.5%, transparent)" gap={24} size={1} />
        <Controls showInteractive={false} className="!gap-px !rounded-lg !border !border-foreground/10 !shadow-none [&_button]:!border-foreground/5 [&_button]:!bg-surface [&_button:hover]:!bg-default [&_button]:!fill-foreground/55" />
        <Panel position="top-right">
          <div className="flex items-center gap-3 rounded-lg border border-foreground/[0.07] bg-background/80 px-2.5 py-1.5 text-[10.5px] text-foreground/45 backdrop-blur-sm">
            <span className="flex items-center gap-1.5"><span className="h-px w-4 bg-foreground/45" />live</span>
            <span className="flex items-center gap-1.5"><span className="h-px w-4 border-t border-dashed border-foreground/45" />lifecycle</span>
          </div>
        </Panel>
      </ReactFlow>
    </div>
  )

}
