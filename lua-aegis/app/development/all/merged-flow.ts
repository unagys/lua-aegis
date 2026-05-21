import type { Edge, Node }   from '@xyflow/react'
import type { BlockNodeData } from '../_shared/block-node'
import type { FlowEdgeData }  from '../_shared/canvas'

import { SYSTEM_NODES,    SYSTEM_EDGES    } from '../system-overview/flow-data'
import { WHITELIST_NODES, WHITELIST_EDGES } from '../whitelist-flow/flow-data'
import { BOT_NODES,       BOT_EDGES       } from '../bot-flow/flow-data'
import { DEFENSE_NODES,   DEFENSE_EDGES   } from '../defense-catalog/flow-data'
import { DATA_NODES,      DATA_EDGES      } from '../data-model/flow-data'
import { DEPLOY_NODES,    DEPLOY_EDGES    } from '../deployment/flow-data'
import { ROADMAP_NODES,   ROADMAP_EDGES   } from '../roadmap/flow-data'

// - merge every subsystem flow into a single canvas. each subsystem occupies its own vertical zone, - \\
// - with a giant "section header" node prefixing it. node ids are prefixed by section so edges from  - \\
// - each subsystem keep referring to the right targets without collisions.                            - \\

interface FlowChunk {
  prefix     : string
  title      : string
  subtitle   : string
  accent     : BlockNodeData['accent']
  icon       : BlockNodeData['icon']
  y_offset   : number
  nodes      : Node<BlockNodeData>[]
  edges      : Edge<FlowEdgeData>[]
}

const __CHUNKS: FlowChunk[] = [
  { prefix: 'so',  title: '01 · System Overview',              subtitle: 'three packages · data flow · auth · cache · external integrations',                         accent: 'violet',  icon: 'routing', y_offset: 100,   nodes: SYSTEM_NODES,    edges: SYSTEM_EDGES    },
  { prefix: 'wf',  title: '02 · Whitelist Flow (v9)',          subtitle: 'loader UA gate → preload → init → start → heartbeat → script_serve + WS · v8 shadow',       accent: 'emerald', icon: 'code',    y_offset: 1100,  nodes: WHITELIST_NODES, edges: WHITELIST_EDGES },
  { prefix: 'bf',  title: '03 · Discord Bot Flows',             subtitle: 'admin bot (3 cmds) + user bot (14 cmds + 5 panel btns) → /api/v3',                          accent: 'sky',     icon: 'cpu',     y_offset: 2400,  nodes: BOT_NODES,       edges: BOT_EDGES       },
  { prefix: 'df',  title: '04 · Anti-Bypass Defense Catalog',   subtitle: '3 pre-gate · 8 server · 3 provider verify → verdict → block/pass · 10 client roadmap',     accent: 'rose',    icon: 'shield',  y_offset: 3700,  nodes: DEFENSE_NODES,   edges: DEFENSE_EDGES   },
  { prefix: 'dm',  title: '05 · Data Model',                    subtitle: 'config · exec · reward · audit · meta — FK cascade + loose ref graph + retention',          accent: 'fuchsia', icon: 'db',      y_offset: 5000,  nodes: DATA_NODES,      edges: DATA_EDGES      },
  { prefix: 'dp',  title: '06 · Deployment Topology',           subtitle: 'Hostinger VPS + Supabase Pro (PITR) + Cloudflare + R2 + self-hosted Redis · 16 cron jobs',  accent: 'cyan',    icon: 'server',  y_offset: 6000,  nodes: DEPLOY_NODES,    edges: DEPLOY_EDGES    },
  { prefix: 'rm',  title: '07 · Goal & Roadmap',                subtitle: 'shipped (13 milestones) → in-progress → planned → aspirational → goal',                     accent: 'yellow',  icon: 'star',    y_offset: 7200,  nodes: ROADMAP_NODES,   edges: ROADMAP_EDGES   },
]

const __HEADER_X = 0
const __HEADER_Y_DELTA = -80                // - section header sits 80px above the subsystem's nodes - \\

const __make_header = (chunk: FlowChunk): Node<BlockNodeData> => ({
  id      : `__hdr_${chunk.prefix}`,
  type    : 'block',
  position: { x: __HEADER_X, y: chunk.y_offset + __HEADER_Y_DELTA },
  data    : {
    label : chunk.title,
    sub   : chunk.subtitle,
    accent: chunk.accent,
    icon  : chunk.icon,
  } as BlockNodeData & Record<string, unknown>,
})

const __prefixed_nodes = (chunk: FlowChunk): Node<BlockNodeData>[] =>
  chunk.nodes.map(n => ({
    ...n,
    id      : `${chunk.prefix}__${n.id}`,
    position: { x: n.position.x, y: n.position.y + chunk.y_offset },
  }))

const __prefixed_edges = (chunk: FlowChunk): Edge<FlowEdgeData>[] =>
  chunk.edges.map(e => ({
    ...e,
    id    : `${chunk.prefix}__${e.id}`,
    source: `${chunk.prefix}__${e.source}`,
    target: `${chunk.prefix}__${e.target}`,
  }))

// - exported merged datasets. consumers (the /all page) just pass these into DevFlowCanvas. - \\

export const MERGED_NODES: Node<BlockNodeData>[] = __CHUNKS.flatMap(c => [
  __make_header(c),
  ...__prefixed_nodes(c),
])

export const MERGED_EDGES: Edge<FlowEdgeData>[] = __CHUNKS.flatMap(__prefixed_edges)
