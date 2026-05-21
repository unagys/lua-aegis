'use client'

import { useMemo }                                                         from 'react'
import { Background, BackgroundVariant, Controls, MarkerType,
         ReactFlow, type Edge, type Node }                                  from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import '../rewards-flow/_styles.css'
import { BlockNodeComponent, type BlockNodeData }                           from './block-node'

// - shared canvas wrapper. all new (development) pages mount this with their flow-data. consistent  - \\
// - dark theme matching rewards-flow. one generic BlockNode component handles every kind of node    - \\
// - via config (color accent + icon name in data).                                                   - \\

export type EdgeKind =
  | 'request'    | 'response'   | 'redirect'   | 'db-write'
  | 'external'   | 'external-resp'             | 'branch-ok'
  | 'branch-fail'| 'terminal'   | 'cache-hit'  | 'invalidate'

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
  'cache-hit'    : { stroke: 'rgb(244 114 182)', strokeWidth: 1.6, strokeDasharray: '3 3', animated: true },
  'invalidate'   : { stroke: 'rgb(251 113 133)', strokeWidth: 1.2, strokeDasharray: '3 3' },
}

export interface FlowEdgeData extends Record<string, unknown> { kind: EdgeKind; label?: string }
export type FlowNode = Node<BlockNodeData>

interface CanvasProps {
  nodes      : FlowNode[]
  edges      : Edge<FlowEdgeData>[]
  height    ?: number
  /** when true: render edge-to-edge (no rounded ring/border, fills container).
   *  use for the /all page that should be 100% canvas with no chrome. */
  fullscreen?: boolean
}

/**
 * @description headless React Flow canvas with our dark theme + a single generic block node type.
 *   parents pass in nodes + edges from their own flow-data.ts. height defaults to 560px.
 *   fullscreen=true removes the rounded ring + lets the canvas fill its container.
 * @param {CanvasProps} props
 * @returns the rendered canvas JSX
 */
export function DevFlowCanvas({ nodes, edges, height = 560, fullscreen = false }: CanvasProps) {

  const node_types = useMemo(() => ({ block: BlockNodeComponent }), [])

  const styled_edges = useMemo<Edge<FlowEdgeData>[]>(() => edges.map(e => {
    const kind = (e.data?.kind ?? 'request') as EdgeKind
    const style = __EDGE_STYLE[kind] ?? __EDGE_STYLE['request']
    return {
      ...e,
      type        : 'smoothstep',
      animated    : style.animated ?? false,
      style       : { stroke: style.stroke, strokeWidth: style.strokeWidth, strokeDasharray: style.strokeDasharray },
      label       : e.data?.label,
      labelStyle  : { fill: 'rgba(255,255,255,0.75)', fontSize: 10, fontFamily: 'ui-monospace, monospace' },
      labelBgStyle: { fill: 'rgba(10,10,12,0.7)' },
      markerEnd   : { type: MarkerType.ArrowClosed, color: style.stroke, width: 16, height: 16 },
    }
  }), [edges])

  const __wrapper_cls = fullscreen
    ? 'bg-[#0a0a0c] w-full h-full overflow-hidden'
    : 'rounded-2xl bg-[#0a0a0c] ring-1 ring-white/8 overflow-hidden'
  const __wrapper_style: React.CSSProperties = fullscreen ? { width: '100%', height: '100%' } : { height }

  return (
    <div className={__wrapper_cls} style={__wrapper_style}>
      <ReactFlow
        nodes={nodes}
        edges={styled_edges}
        nodeTypes={node_types}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        minZoom={0.05}
        maxZoom={2}
        proOptions={{ hideAttribution: true }}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="rgba(255,255,255,0.06)" />
        <Controls position="bottom-right" showInteractive={false} />
      </ReactFlow>
    </div>
  )

}
