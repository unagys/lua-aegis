import { Handle, Position, type NodeProps } from '@xyflow/react'
import { ServerSquare, LockKeyhole }         from '@solar-icons/react'
import { type LuaAegisApiNode }               from '../flow-data'

/**
 * @description render a lua-aegis api endpoint node — skeuomorphic raised shell with:
 *   header row: icon + label + method badge
 *   inset endpoint cavity: monospace path
 *   optional security row: lock icon + auth/signing summary
 * @param props - react-flow NodeProps with label / endpoint / method / security
 * @returns the rendered api node JSX
 */
export function LuaAegisApiNodeComponent({ data }: NodeProps<LuaAegisApiNode>) {

  const __method_bg =
      data.method === 'POST' ? 'bg-emerald-500/15 text-emerald-200 ring-emerald-400/30'
    : data.method === 'GET'  ? 'bg-sky-500/15      text-sky-200      ring-sky-400/30'
    : data.method === 'WS'   ? 'bg-violet-500/15   text-violet-200   ring-violet-400/30'
    :                          'bg-white/10        text-white/70     ring-white/15'

  return (
    <div className="rounded-2xl bg-linear-to-b from-[#202020] to-[#191919] p-3 w-72 shadow-[0_1px_0.5px_#ffffff1a_inset,0_1px_2px_#ffffff35_inset,0_8px_10px_-7px_#00000080,0_2px_4px_-1px_#00000050]">
      <Handle type="target" position={Position.Left}  className="size-2! bg-violet-400! border-0! shadow-[0_0_0_2px_#191919]!" />

      <div className="flex items-center gap-2">
        <div className="flex size-7 items-center justify-center rounded-lg bg-violet-500/20 ring-1 ring-violet-400/40 shadow-[0_0.5px_0_#ffffff40,0_2px_4px_#00000080_inset]">
          <ServerSquare size={14} color="rgb(196 181 253)" weight="Bold" />
        </div>
        <span className="text-[13px] font-medium text-white/95 flex-1 truncate">{data.label}</span>
        {data.method ? (
          <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded ring-1 ${__method_bg}`}>
            {data.method}
          </span>
        ) : null}
      </div>

      {/* - inset cavity holding the endpoint path - */}
      <div className="mt-2 rounded-lg bg-[#0e0e0e] px-2.5 py-1.5 shadow-[0_0.5px_0_#ffffff50,0_2px_6px_#00000090_inset]">
        <div className="text-[10px] text-violet-200/75 font-mono leading-snug">{data.endpoint}</div>
      </div>

      {/* - optional security row: lock icon + one-line auth/signing summary - */}
      {data.security ? (
        <div className="mt-2 flex items-start gap-1.5 pl-1">
          <LockKeyhole size={10} color="rgba(165, 180, 252, 0.7)" weight="Bold" />
          <div className="text-[10px] text-violet-200/55 font-mono leading-snug flex-1">{data.security}</div>
        </div>
      ) : null}

      <Handle type="source" position={Position.Right} className="size-2! bg-violet-400! border-0! shadow-[0_0_0_2px_#191919]!" />
    </div>
  )

}
