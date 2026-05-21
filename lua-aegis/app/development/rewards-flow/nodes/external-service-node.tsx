import { Handle, Position, type NodeProps } from '@xyflow/react'
import { ShieldCheck }                       from '@solar-icons/react'
import { type ExternalServiceNode }          from '../flow-data'

/**
 * @description render a third-party external service node — skeuomorphic raised shell with amber-accent icon tile
 * @param props - react-flow NodeProps, where data carries label + purpose summary
 * @returns the rendered external service node JSX
 */
export function ExternalServiceNodeComponent({ data }: NodeProps<ExternalServiceNode>) {

  return (
    <div className="rounded-2xl bg-linear-to-b from-[#202020] to-[#191919] px-3.5 py-2.5 w-72 shadow-[0_1px_0.5px_#ffffff1a_inset,0_1px_2px_#ffffff35_inset,0_8px_10px_-7px_#00000080,0_2px_4px_-1px_#00000050]">
      <Handle type="target" position={Position.Bottom} className="size-2! bg-amber-400! border-0! shadow-[0_0_0_2px_#191919]!" />

      <div className="flex items-center gap-2.5">
        <div className="flex size-7 items-center justify-center rounded-full bg-amber-500/20 ring-1 ring-amber-400/40 shadow-[0_0.5px_0_#ffffff40,0_2px_4px_#00000080_inset]">
          <ShieldCheck size={14} color="rgb(252 211 77)" weight="Bold" />
        </div>
        <div className="flex flex-col leading-tight flex-1 min-w-0">
          <span className="text-xs font-medium text-white/95 truncate">{data.label}</span>
          <span className="text-[10px] text-amber-200/70 mt-0.5 leading-snug">{data.purpose}</span>
        </div>
      </div>

      <Handle type="source" position={Position.Bottom} className="size-2! bg-amber-400! border-0! shadow-[0_0_0_2px_#191919]!" />
    </div>
  )

}
