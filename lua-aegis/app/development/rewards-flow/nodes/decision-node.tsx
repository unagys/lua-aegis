import { Handle, Position, type NodeProps } from '@xyflow/react'
import { QuestionCircle }                    from '@solar-icons/react'
import { type DecisionNode }                 from '../flow-data'

/**
 * @description render a decision/branch node — skeuomorphic raised shell with yellow-accent icon tile + ok/fail handles
 * @param props - react-flow NodeProps, where data carries the question label
 * @returns the rendered decision node JSX
 */
export function DecisionNodeComponent({ data }: NodeProps<DecisionNode>) {

  return (
    <div className="rounded-2xl bg-linear-to-b from-[#221d10] to-[#1a160c] px-3.5 py-2.5 min-w-50 shadow-[0_1px_0.5px_#fde04733_inset,0_1px_2px_#fde04722_inset,0_8px_10px_-7px_#00000080,0_2px_4px_-1px_#00000050]">
      <Handle type="target" position={Position.Left} className="size-2! bg-yellow-400! border-0! shadow-[0_0_0_2px_#191919]!" />

      <div className="flex items-center gap-2.5">
        <div className="flex size-7 items-center justify-center rounded-lg bg-yellow-500/20 ring-1 ring-yellow-400/50 shadow-[0_0.5px_0_#ffffff40,0_2px_4px_#00000080_inset]">
          <QuestionCircle size={14} color="rgb(253 224 71)" weight="Bold" />
        </div>
        <span className="text-[13px] font-medium text-yellow-50">{data.label}</span>
      </div>

      {/* - two right-edge source handles: ok (green) higher, fail (red) lower; down (red) for fall-through fail outcomes - */}
      <Handle id="ok"   type="source" position={Position.Right}  className="size-2! bg-emerald-400! border-0! shadow-[0_0_0_2px_#191919]!" style={{ top: '38%' }} />
      <Handle id="fail" type="source" position={Position.Right}  className="size-2! bg-rose-400!    border-0! shadow-[0_0_0_2px_#191919]!" style={{ top: '72%' }} />
      <Handle id="down" type="source" position={Position.Bottom} className="size-2! bg-rose-400!    border-0! shadow-[0_0_0_2px_#191919]!" />
    </div>
  )

}
