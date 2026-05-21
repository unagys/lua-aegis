import { Handle, Position, type NodeProps } from '@xyflow/react'
import { Database }                          from '@solar-icons/react'
import { type LuaAegisDbNode }               from '../flow-data'

/**
 * @description render a lua-aegis db table node — skeuomorphic raised shell with slate accent + inset op badge
 * @param props - react-flow NodeProps, where data carries the table label + sql op
 * @returns the rendered db node JSX
 */
export function LuaAegisDbNodeComponent({ data }: NodeProps<LuaAegisDbNode>) {

  const __op_color =
      data.op === 'INSERT' ? 'bg-emerald-500/15 text-emerald-200 ring-emerald-400/30'
    : data.op === 'UPDATE' ? 'bg-amber-500/15   text-amber-200   ring-amber-400/30'
    :                        'bg-sky-500/15     text-sky-200     ring-sky-400/30'

  return (
    <div className="rounded-2xl bg-linear-to-b from-[#202020] to-[#191919] p-3 min-w-50 shadow-[0_1px_0.5px_#ffffff1a_inset,0_1px_2px_#ffffff35_inset,0_8px_10px_-7px_#00000080,0_2px_4px_-1px_#00000050]">
      <Handle type="target" position={Position.Left}  className="size-2! bg-slate-400! border-0! shadow-[0_0_0_2px_#191919]!" />

      <div className="flex items-center gap-2">
        <div className="flex size-7 items-center justify-center rounded-lg bg-slate-500/20 ring-1 ring-slate-400/40 shadow-[0_0.5px_0_#ffffff40,0_2px_4px_#00000080_inset]">
          <Database size={14} color="rgb(203 213 225)" weight="Bold" />
        </div>
        <span className="text-[13px] font-medium text-white/95 font-mono">{data.label}</span>
      </div>

      <div className="mt-2">
        <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded ring-1 ${__op_color}`}>
          {data.op}
        </span>
      </div>

      <Handle type="source" position={Position.Right} className="size-2! bg-slate-400! border-0! shadow-[0_0_0_2px_#191919]!" />
    </div>
  )

}
