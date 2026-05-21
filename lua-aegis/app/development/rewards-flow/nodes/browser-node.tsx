import { Handle, Position, type NodeProps } from '@xyflow/react'
import { Global }                            from '@solar-icons/react'
import { type BrowserNode }                  from '../flow-data'

/**
 * @description render the browser-tab lane node — skeuomorphic raised shell with neutral icon tile
 * @param props - react-flow NodeProps, where data carries the label + optional sub
 * @returns the rendered browser node JSX
 */
export function BrowserNodeComponent({ data }: NodeProps<BrowserNode>) {

  return (
    <div className="flex items-center gap-3 rounded-2xl bg-linear-to-b from-[#202020] to-[#191919] px-3.5 py-2.5 min-w-45 shadow-[0_1px_0.5px_#ffffff1a_inset,0_1px_2px_#ffffff35_inset,0_8px_10px_-7px_#00000080,0_2px_4px_-1px_#00000050]">
      <Handle type="target" position={Position.Left}  className="size-2! bg-white/50! border-0! shadow-[0_0_0_2px_#191919]!" />
      <div className="flex size-9 items-center justify-center rounded-lg bg-white/8 ring-1 ring-white/20 shadow-[0_0.5px_0_#ffffff50,0_2px_4px_#00000080_inset]">
        <Global size={18} color="rgba(255,255,255,0.85)" weight="Bold" />
      </div>
      <div className="flex flex-col leading-tight">
        <span className="text-sm font-medium text-white/95">{data.label}</span>
        {data.sub ? <span className="text-[10px] text-white/45 font-mono mt-0.5">{data.sub}</span> : null}
      </div>
      <Handle type="source" position={Position.Right} className="size-2! bg-white/50! border-0! shadow-[0_0_0_2px_#191919]!" />
    </div>
  )

}
