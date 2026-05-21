import { Handle, Position, type NodeProps }    from '@xyflow/react'
import { CheckCircle, CloseCircle, Hourglass } from '@solar-icons/react'
import { type OutcomeNode }                    from '../flow-data'

/**
 * @description render a terminal outcome node — skeuomorphic raised shell colored by kind (success/blocked/abandoned), with reason in inset cavity
 * @param props - react-flow NodeProps, where data carries label + kind + optional reason text
 * @returns the rendered outcome node JSX
 */
export function OutcomeNodeComponent({ data }: NodeProps<OutcomeNode>) {

  const __theme =
      data.kind === 'success'   ? {
                                     gradient: 'from-[#0f2018] to-[#0c1812]',
                                     glow    : '0_1px_0.5px_#34d39922_inset,0_1px_2px_#34d39922_inset',
                                     pill    : 'bg-emerald-500/20 ring-emerald-400/50',
                                     ico     : 'rgb(110 231 183)',
                                     text    : 'text-emerald-50',
                                     sub     : 'text-emerald-200/70',
                                     hdl     : 'bg-emerald-400!',
                                     Icon    : CheckCircle,
                                   }
    : data.kind === 'blocked'   ? {
                                     gradient: 'from-[#211013] to-[#180c0e]',
                                     glow    : '0_1px_0.5px_#fb718533_inset,0_1px_2px_#fb718522_inset',
                                     pill    : 'bg-rose-500/20 ring-rose-400/50',
                                     ico     : 'rgb(253 164 175)',
                                     text    : 'text-rose-50',
                                     sub     : 'text-rose-200/70',
                                     hdl     : 'bg-rose-400!',
                                     Icon    : CloseCircle,
                                   }
    :                              {
                                     gradient: 'from-[#211710] to-[#18120b]',
                                     glow    : '0_1px_0.5px_#fb923c33_inset,0_1px_2px_#fb923c22_inset',
                                     pill    : 'bg-orange-500/20 ring-orange-400/50',
                                     ico     : 'rgb(253 186 116)',
                                     text    : 'text-orange-50',
                                     sub     : 'text-orange-200/70',
                                     hdl     : 'bg-orange-400!',
                                     Icon    : Hourglass,
                                   }

  return (
    <div
      className={`rounded-2xl bg-linear-to-b ${__theme.gradient} px-3.5 py-2.5 min-w-55`}
      style={{ boxShadow: `${__theme.glow},0_8px_10px_-7px_#00000080,0_2px_4px_-1px_#00000050` }}
    >
      <Handle type="target" position={Position.Left} className={`size-2! ${__theme.hdl} border-0! shadow-[0_0_0_2px_#191919]!`} />

      <div className="flex items-center gap-2.5">
        <div className={`flex size-7 items-center justify-center rounded-lg ring-1 ${__theme.pill} shadow-[0_0.5px_0_#ffffff40,0_2px_4px_#00000080_inset]`}>
          <__theme.Icon size={14} color={__theme.ico} weight="Bold" />
        </div>
        <span className={`text-[13px] font-medium ${__theme.text}`}>{data.label}</span>
      </div>

      {data.reason ? (
        <div className="mt-2 rounded-lg bg-[#0e0e0e] px-2.5 py-1.5 shadow-[0_0.5px_0_#ffffff50,0_2px_6px_#00000090_inset]">
          <div className={`text-[10px] ${__theme.sub}`}>{data.reason}</div>
        </div>
      ) : null}
    </div>
  )

}
