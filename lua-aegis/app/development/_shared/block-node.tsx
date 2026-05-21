import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import {
  UserRounded, Globus, ServerSquare, Database, ShieldCheck, Routing,
  CodeCircle, Cpu, Bolt, Star, CheckCircle, Forbidden, AddSquare,
  ChatRoundLine, Box, Lock, Settings, MagniferZoomIn, AlarmAdd,
}                                            from '@solar-icons/react'

// - generic flow node. configurable via data.kind (color accent) + data.icon (Solar icon name). - \\
// - replaces the rewards-flow per-type custom node components for the new (development) pages.   - \\

export type NodeAccent =
  | 'sky' | 'violet' | 'emerald' | 'amber' | 'rose' | 'cyan' | 'fuchsia' | 'slate' | 'yellow'

export type NodeIcon =
  | 'user' | 'globe' | 'server' | 'db' | 'shield' | 'routing' | 'code' | 'cpu'
  | 'bolt' | 'star'  | 'check'  | 'block'        | 'add'     | 'chat' | 'box'
  | 'lock' | 'settings' | 'magnifier' | 'alarm'

export interface BlockNodeData extends Record<string, unknown> {
  label      : string
  sub       ?: string
  detail    ?: string
  accent    ?: NodeAccent
  icon      ?: NodeIcon
  group_kind?: 'package' | 'external' | 'cache' | 'db' | 'api' | 'cron'
}

const __ACCENTS: Record<NodeAccent, { ring: string; bg: string; icon: string; handle: string }> = {
  sky     : { ring: 'ring-sky-400/40',     bg: 'bg-sky-500/15',     icon: 'rgb(125 211 252)', handle: 'bg-sky-400!'     },
  violet  : { ring: 'ring-violet-400/40',  bg: 'bg-violet-500/15',  icon: 'rgb(196 181 253)', handle: 'bg-violet-400!'  },
  emerald : { ring: 'ring-emerald-400/40', bg: 'bg-emerald-500/15', icon: 'rgb(110 231 183)', handle: 'bg-emerald-400!' },
  amber   : { ring: 'ring-amber-400/40',   bg: 'bg-amber-500/15',   icon: 'rgb(252 211 77)',  handle: 'bg-amber-400!'   },
  rose    : { ring: 'ring-rose-400/40',    bg: 'bg-rose-500/15',    icon: 'rgb(252 165 165)', handle: 'bg-rose-400!'    },
  cyan    : { ring: 'ring-cyan-400/40',    bg: 'bg-cyan-500/15',    icon: 'rgb(103 232 249)', handle: 'bg-cyan-400!'    },
  fuchsia : { ring: 'ring-fuchsia-400/40', bg: 'bg-fuchsia-500/15', icon: 'rgb(240 171 252)', handle: 'bg-fuchsia-400!' },
  slate   : { ring: 'ring-slate-400/40',   bg: 'bg-slate-500/15',   icon: 'rgb(203 213 225)', handle: 'bg-slate-400!'   },
  yellow  : { ring: 'ring-yellow-400/40',  bg: 'bg-yellow-500/15',  icon: 'rgb(253 224 71)',  handle: 'bg-yellow-400!'  },
}

const __ICONS: Record<NodeIcon, typeof UserRounded> = {
  'user'     : UserRounded,
  'globe'    : Globus,
  'server'   : ServerSquare,
  'db'       : Database,
  'shield'   : ShieldCheck,
  'routing'  : Routing,
  'code'     : CodeCircle,
  'cpu'      : Cpu,
  'bolt'     : Bolt,
  'star'     : Star,
  'check'    : CheckCircle,
  'block'    : Forbidden,
  'add'      : AddSquare,
  'chat'     : ChatRoundLine,
  'box'      : Box,
  'lock'     : Lock,
  'settings' : Settings,
  'magnifier': MagniferZoomIn,
  'alarm'    : AlarmAdd,
}

/**
 * @description render a flow node with skeuomorphic raised shell, accent icon tile, label + sub.
 * @param props - NodeProps with our BlockNodeData (constrained as Node<BlockNodeData, 'block'>)
 * @returns the rendered node JSX
 */
export function BlockNodeComponent({ data }: NodeProps<Node<BlockNodeData>>) {

  const __d  = data ?? {} as BlockNodeData
  const a    = __ACCENTS[__d.accent ?? 'violet']
  const Icon = __ICONS[__d.icon ?? 'routing']

  return (
    <div className="flex items-center gap-3 rounded-2xl bg-linear-to-b from-[#202020] to-[#191919] px-3.5 py-2.5 min-w-44 max-w-64 shadow-[0_1px_0.5px_#ffffff1a_inset,0_1px_2px_#ffffff35_inset,0_8px_10px_-7px_#00000080,0_2px_4px_-1px_#00000050]">
      <div className={`flex size-9 shrink-0 items-center justify-center rounded-full ring-1 ${a.bg} ${a.ring} shadow-[0_0.5px_0_#ffffff50,0_2px_4px_#00000080_inset]`}>
        <Icon size={16} color={a.icon} weight="Bold" />
      </div>
      <div className="flex flex-col leading-tight min-w-0">
        <span className="text-[13px] font-medium text-white/95 truncate">{__d.label}</span>
        {__d.sub ? <span className="text-[10px] text-white/45 font-mono mt-0.5 truncate">{__d.sub}</span> : null}
        {__d.detail ? <span className="text-[10px] text-white/55 mt-0.5 leading-tight line-clamp-2">{__d.detail}</span> : null}
      </div>
      <Handle type="target" position={Position.Left}  className={`size-2! ${a.handle} border-0! shadow-[0_0_0_2px_#191919]!`} />
      <Handle type="source" position={Position.Right} className={`size-2! ${a.handle} border-0! shadow-[0_0_0_2px_#191919]!`} />
    </div>
  )

}
