import { Handle, Position, type NodeProps } from '@xyflow/react'
import { Gift }                              from '@solar-icons/react'
import { type AdProviderNode }               from '../flow-data'

/**
 * @description render an ad-locker provider node — skeuomorphic raised shell with indigo-accent icon tile.
 *   if `contract` is present (used for provider anti-bypass APIs), renders it in an inset cavity below
 *   the tier line.
 * @param props - react-flow NodeProps where data carries provider name + optional tier + optional contract
 * @returns the rendered ad-provider node JSX
 */
export function AdProviderNodeComponent({ data }: NodeProps<AdProviderNode>) {

  return (
    <div className="rounded-2xl bg-linear-to-b from-[#202020] to-[#191919] px-3.5 py-2.5 w-72 shadow-[0_1px_0.5px_#ffffff1a_inset,0_1px_2px_#ffffff35_inset,0_8px_10px_-7px_#00000080,0_2px_4px_-1px_#00000050]">
      <Handle type="target" position={Position.Left}  className="size-2! bg-indigo-400! border-0! shadow-[0_0_0_2px_#191919]!" />

      <div className="flex items-center gap-2.5">
        <div className="flex size-8 items-center justify-center rounded-lg bg-indigo-500/20 ring-1 ring-indigo-400/40 shadow-[0_0.5px_0_#ffffff40,0_2px_4px_#00000080_inset]">
          <Gift size={15} color="rgb(165 180 252)" weight="Bold" />
        </div>
        <div className="flex flex-col leading-tight flex-1 min-w-0">
          <span className="text-sm font-medium text-white/95 truncate">{data.label}</span>
          {data.tier ? <span className="text-[10px] text-indigo-200/65 font-mono mt-0.5 truncate">{data.tier}</span> : null}
        </div>
      </div>

      {/* - inset cavity holding the API contract (only present for provider anti-bypass nodes) - */}
      {data.contract ? (
        <div className="mt-2 rounded-lg bg-[#0e0e0e] px-2.5 py-1.5 shadow-[0_0.5px_0_#ffffff50,0_2px_6px_#00000090_inset]">
          <div className="text-[10px] text-indigo-200/70 font-mono leading-snug">{data.contract}</div>
        </div>
      ) : null}

      <Handle type="source" position={Position.Right} className="size-2! bg-indigo-400! border-0! shadow-[0_0_0_2px_#191919]!" />
    </div>
  )

}
