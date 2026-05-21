import { Handle, Position, type NodeProps } from '@xyflow/react'
import { Shield, ShieldCheck }                from '@solar-icons/react'
import { type DefenseNode }                   from '../flow-data'

/**
 * @description split the technique string on " — " (em-dash with spaces). first half is the
 *   trigger condition; second half is the false-positive mitigation note. used to render two
 *   visually distinct rows inside the inset cavity.
 * @param technique - the full technique string from flow-data
 * @returns tuple [trigger, fpMitigation?]
 */
function __split_technique(technique: string): [string, string | undefined] {

  const __i = technique.indexOf(' — ')
  if (__i === -1) return [technique, undefined]
  return [technique.slice(0, __i), technique.slice(__i + 3)]

}

/**
 * @description render a defense node — anti-userscript (client) or anti-bypass (server).
 *   shows label + mode badge (hard / soft + weight) + a two-row inset cavity:
 *   "trigger condition" on top, "false-positive mitigation" below.
 * @param props - react-flow NodeProps where data carries label + side + technique + mode + weight
 * @returns the rendered defense node JSX
 */
export function DefenseNodeComponent({ data }: NodeProps<DefenseNode>) {

  const __theme =
      data.side === 'client'
        ? {
            gradient: 'from-[#1f1112] to-[#180c0e]',
            pill    : 'bg-rose-500/20 ring-rose-400/50',
            text    : 'text-rose-50',
            sub     : 'text-rose-200/65',
            mute    : 'text-rose-200/40',
            handle  : 'bg-rose-400!',
            ico     : 'rgb(253 164 175)',
            Icon    : Shield,
            tag     : 'client',
            tagBg   : 'bg-rose-500/15 text-rose-200 ring-rose-400/30',
          }
        : {
            gradient: 'from-[#1d1124] to-[#150c1a]',
            pill    : 'bg-fuchsia-500/20 ring-fuchsia-400/50',
            text    : 'text-fuchsia-50',
            sub     : 'text-fuchsia-200/70',
            mute    : 'text-fuchsia-200/40',
            handle  : 'bg-fuchsia-400!',
            ico     : 'rgb(240 171 252)',
            Icon    : ShieldCheck,
            tag     : 'server',
            tagBg   : 'bg-fuchsia-500/15 text-fuchsia-200 ring-fuchsia-400/30',
          }

  const [__trigger, __fp] = __split_technique(data.technique)

  // - mode badge: hard = single-signal block; soft = weight-N (contributes to score aggregate) - \\
  const __mode_label =
      data.mode === 'soft' && typeof data.weight === 'number'
        ? `soft · w=${data.weight.toFixed(1)}`
        : data.mode === 'hard'
        ? 'hard'
        : null

  const __mode_bg =
      data.mode === 'hard'
        ? 'bg-emerald-500/15 text-emerald-200 ring-emerald-400/40'
        : 'bg-amber-500/15 text-amber-200 ring-amber-400/40'

  return (
    <div className={`rounded-2xl bg-linear-to-b ${__theme.gradient} p-3 w-72 shadow-[0_1px_0.5px_#ffffff1a_inset,0_1px_2px_#ffffff35_inset,0_8px_10px_-7px_#00000080,0_2px_4px_-1px_#00000050]`}>
      <Handle type="target" position={Position.Left}  className={`size-2! ${__theme.handle} border-0! shadow-[0_0_0_2px_#191919]!`} />

      <div className="flex items-center gap-2">
        <div className={`flex size-7 items-center justify-center rounded-lg ring-1 ${__theme.pill} shadow-[0_0.5px_0_#ffffff40,0_2px_4px_#00000080_inset]`}>
          <__theme.Icon size={14} color={__theme.ico} weight="Bold" />
        </div>
        <span className={`text-[13px] font-medium ${__theme.text} flex-1 truncate`}>{data.label}</span>
        <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded ring-1 ${__theme.tagBg}`}>{__theme.tag}</span>
        {__mode_label ? (
          <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded ring-1 ${__mode_bg}`}>{__mode_label}</span>
        ) : null}
      </div>

      {/* - inset cavity: trigger condition (top) + optional fp-mitigation (bottom, dimmed) - */}
      <div className="mt-2 rounded-lg bg-[#0e0e0e] px-2.5 py-2 shadow-[0_0.5px_0_#ffffff50,0_2px_6px_#00000090_inset]">
        <div className={`text-[10px] font-mono ${__theme.sub} leading-snug`}>{__trigger}</div>
        {__fp ? (
          <div className={`text-[10px] font-mono ${__theme.mute} leading-snug mt-1 pl-2 border-l border-white/8`}>
            ↳ {__fp}
          </div>
        ) : null}
      </div>

      <Handle type="source" position={Position.Right} className={`size-2! ${__theme.handle} border-0! shadow-[0_0_0_2px_#191919]!`} />
    </div>
  )

}
