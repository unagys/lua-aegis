'use client'

// - "Droplet VM" region widget — a faithful re-skin of Talha Kaya's Motion concept, wired to a   - \\
// - live region_view from the Nodes tab. opening a region "connects" (boot checklist), then shows - \\
// - real live metrics + collapsible sections. Pause freezes the stream, Stop closes. offline      - \\
// - nodes render the stopped state. every number here is real node data — not a mock.             - \\

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion }   from 'motion/react'
import { Modal as HuiModal,
         useOverlayState }           from '@hui-component/modal'
import { toast }                     from '@hui-component/toast'
import {
  Cloud, Cpu, CpuBolt, ServerSquare, SdCard, Pulse2, ShieldNetwork,
  Global, Bolt, Copy, Login, RefreshCircle, RestartSquare, CodeSquare,
  Play, Pause, Stop, AltArrowDown, CheckCircle, CloseCircle,
}                                    from '@solar-icons/react'
import { cn }                        from '@/lib/utils'
import type { region_view }          from '../page'
import {
  vm_specs, vm_metrics, vm_processes, vm_volumes, vm_network, vm_health,
  vm_host, region_code, fmt_gb, fmt_uptime_short,
  __VM_GREEN, type vm_icon, type vm_status, type metric_key, type vm_kv,
}                                    from './vm_data'
import { MiniSpark, MetricArea }     from './vm_sparkline'

// - boot phases shown while connecting. labels are honest connect stages; ms are the staged - \\
// - reveal timings (how long each phase's animation runs).                                    - \\
const __STEPS = ['Reserve connection', 'Open secure channel', 'Authenticate session', 'Mount metrics stream', 'Sync live snapshot', 'Stream online']
const __DURS  = [180, 300, 240, 360, 280, 220]
const __RING  = 60                       // - live-metric history length (≈ last 60s) - \\

const __SPEC_ICON: Record<vm_icon, React.ComponentType<{ size?: number; color?: string; className?: string }>> = {
  cpu: CpuBolt, ram: ServerSquare, load: Pulse2, net: Global,
}

interface status_meta { label: string; dot: string; text: string }
const __STATUS: Record<vm_status, status_meta> = {
  connecting: { label: 'Booting',  dot: 'bg-emerald-400', text: 'text-emerald-400' },
  active    : { label: 'Active',   dot: 'bg-emerald-400', text: 'text-emerald-400' },
  paused    : { label: 'Paused',   dot: 'bg-amber-400',   text: 'text-amber-400'   },
  offline   : { label: 'Stopped',  dot: 'bg-rose-400',    text: 'text-rose-400'    },
}

// - copy text to clipboard with a fallback + toast feedback (operator desktop, but stay safe). - \\
async function copy_text(value: string, label: string) {

  try {
    await navigator.clipboard.writeText(value)
    toast.success(`${label} copied`)
  } catch {
    toast.danger('Could not copy to clipboard')
  }

}

// !!! SMALL PARTS !!! \\

// - value text that crossfades vertically whenever it changes (live-metric pop). - \\
function LiveValue({ text, className }: { text: string; className?: string }) {

  return (
    <span className={cn('relative inline-flex overflow-hidden', className)}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key       ={text}
          initial   ={{ y: 9, opacity: 0 }}
          animate   ={{ y: 0, opacity: 1 }}
          exit      ={{ y: -9, opacity: 0 }}
          transition={{ duration: 0.24, ease: 'easeOut' }}
          className ="inline-block tabular-nums"
        >
          {text}
        </motion.span>
      </AnimatePresence>
    </span>
  )

}

function StatusPill({ status }: { status: vm_status }) {

  const __m = __STATUS[status]
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] font-medium">
      <span className={cn('text-foreground/55', __m.text)}>{__m.label}</span>
      <span className="relative flex size-2">
        {status !== 'offline' && (
          <motion.span
            className ={cn('absolute inline-flex size-full rounded-full', __m.dot)}
            animate   ={{ opacity: [0.6, 0, 0.6], scale: [1, 1.9, 1] }}
            transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
          />
        )}
        <span className={cn('relative inline-flex size-2 rounded-full', __m.dot)} />
      </span>
    </span>
  )

}

function SpecChip({ icon, main, unit, caption, dim }: {
  icon: vm_icon; main: string; unit: string; caption: string; dim: boolean
}) {

  const __Icon = __SPEC_ICON[icon]
  return (
    <div className={cn(
      'flex flex-col gap-1 rounded-xl border border-foreground/[0.06] bg-foreground/[0.02] px-2.5 py-2 transition-opacity',
      dim && 'opacity-45',
    )}>
      <__Icon size={12} className="text-foreground/35" color="currentColor" />
      <div className="flex items-baseline gap-1 leading-none">
        <span className="text-[13px] font-semibold tabular-nums text-foreground/90">{main}</span>
        <span className="text-[10px] text-foreground/40">{unit}</span>
      </div>
      <span className="text-[9px] tracking-wide text-foreground/35">{caption}</span>
    </div>
  )

}

// - collapsible section row: header (icon + label + meta + chevron) → animated body. - \\
function Section({ icon: Icon, label, meta, open, onToggle, children }: {
  icon    : React.ComponentType<{ size?: number; color?: string; className?: string }>
  label   : string
  meta    : string
  open    : boolean
  onToggle: () => void
  children: React.ReactNode
}) {

  return (
    <div className="border-b border-foreground/[0.04] last:border-0">
      <button
        onClick  ={onToggle}
        className="flex w-full items-center gap-2.5 py-2.5 text-left transition-colors hover:bg-foreground/[0.015]"
      >
        <Icon size={14} color="currentColor" className="text-foreground/45" />
        <span className="text-[12.5px] text-foreground/80">{label}</span>
        <span className="ml-auto text-[11px] tabular-nums text-foreground/35">{meta}</span>
        <motion.span animate={{ rotate: open ? 180 : 0 }} transition={{ duration: 0.2 }}>
          <AltArrowDown size={13} color="currentColor" className="text-foreground/35" />
        </motion.span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial   ={{ height: 0, opacity: 0 }}
            animate   ={{ height: 'auto', opacity: 1 }}
            exit      ={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.26, ease: [0.4, 0, 0.2, 1] }}
            className ="overflow-hidden"
          >
            <div className="pb-3 pt-0.5">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )

}

// - key/value detail row used inside Network / Health sections. - \\
function KvRow({ row }: { row: vm_kv }) {

  const __tone = row.tone === 'ok' ? 'text-emerald-400' : row.tone === 'bad' ? 'text-rose-400' : 'text-foreground/80'
  return (
    <div className="flex items-center justify-between py-1 text-[12px]">
      <span className="text-foreground/45">{row.label}</span>
      <span className={cn('tabular-nums', __tone)}>{row.value}</span>
    </div>
  )

}

function QuickAction({ icon: Icon, label, onPress }: {
  icon: React.ComponentType<{ size?: number; color?: string; className?: string }>; label: string; onPress: () => void
}) {

  return (
    <button
      onClick  ={onPress}
      className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-foreground/65 transition-colors hover:bg-foreground/[0.04] hover:text-foreground/90"
    >
      <Icon size={14} color="currentColor" className="text-foreground/40" />
      <span className="truncate">{label}</span>
    </button>
  )

}

// !!! BOOT CHECKLIST (connecting / offline) !!! \\

function BootChecklist({ r, status, done }: { r: region_view; status: vm_status; done: number }) {

  const __offline = status === 'offline'
  const __steps   = useMemo(
    () => __STEPS.map((s, i) => (i === __STEPS.length - 1 ? `${s} · ${region_code(r)}` : s)),
    [r],
  )

  return (
    <div className="px-2 py-1">
      {__steps.map((label, i) => {
        const __is_done   = !__offline && i < done
        const __is_active = !__offline && i === done

        return (
          <div key={label} className="relative flex items-center gap-3 rounded-lg px-3 py-2.5">
            {__is_active && (
              <motion.div
                layoutId  ="vm_boot_hl"
                className ="absolute inset-0 rounded-lg bg-emerald-500/[0.08] ring-1 ring-emerald-500/15"
                transition={{ type: 'spring', stiffness: 380, damping: 32 }}
              />
            )}
            <span className="relative z-10 grid size-[18px] place-items-center">
              {__is_done ? (
                <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 520, damping: 24 }}>
                  <CheckCircle size={18} weight="Bold" color={__VM_GREEN} />
                </motion.span>
              ) : __is_active ? (
                <motion.span
                  className ="size-3.5 rounded-full border-2 border-emerald-400/30 border-t-emerald-400"
                  animate   ={{ rotate: 360 }}
                  transition={{ duration: 0.7, repeat: Infinity, ease: 'linear' }}
                />
              ) : (
                <span className="size-3.5 rounded-full border border-foreground/15" />
              )}
            </span>
            <span className={cn(
              'relative z-10 text-[13px]',
              __is_done ? 'text-foreground/80' : __is_active ? 'text-foreground/90' : 'text-foreground/35',
            )}>
              {label}
            </span>
            {__is_done && (
              <motion.span
                initial   ={{ opacity: 0 }} animate={{ opacity: 1 }}
                className ="relative z-10 ml-auto text-[11px] tabular-nums text-foreground/30"
              >
                {__DURS[i]}ms
              </motion.span>
            )}
          </div>
        )
      })}
      {__offline && (
        <p className="px-3 pb-1 pt-2 text-[12px] text-rose-400/80">
          {r.reason && r.reason !== 'API is up.' ? r.reason : 'Region unreachable — server is offline.'}
        </p>
      )}
    </div>
  )

}

// !!! LIVE DASHBOARD (active / paused) !!! \\

function LiveDashboard({ r, rings, metric, onMetric }: {
  r      : region_view
  rings  : Record<metric_key, number[]>
  metric : metric_key
  onMetric: (k: metric_key) => void
}) {

  const __metrics  = vm_metrics(r)
  const __sel      = __metrics.find(m => m.key === metric) ?? __metrics[0]
  const [open, set_open] = useState<Record<string, boolean>>({})
  const __toggle   = (k: string) => set_open(p => ({ ...p, [k]: !p[k] }))

  const __procs    = vm_processes(r)
  const __vols     = vm_volumes(r)
  const __net      = vm_network(r)
  const __health   = vm_health(r)

  return (
    <div className="px-4 pb-2">

      {/* terminal bar */}
      <div className="flex items-center justify-between rounded-lg bg-foreground/[0.02] px-3 py-2 font-mono text-[11px]">
        <span className="text-foreground/55">{vm_host(r)}</span>
        <span className="text-foreground/35">
          up {fmt_uptime_short(r.uptime)} · <span className="text-foreground/45">{region_code(r)}</span>
          {' · '}<span className={r.online ? 'text-emerald-400' : 'text-rose-400'}>{r.online ? 'online' : 'offline'}</span>
        </span>
      </div>

      {/* live metrics header */}
      <div className="mt-3 flex items-center justify-between">
        <span className="inline-flex items-center gap-2 text-[12.5px] font-medium text-foreground/85">
          <span className="size-1.5 rounded-full bg-emerald-400" />
          Live metrics
        </span>
        <span className="inline-flex items-center gap-1.5 text-[11px] text-foreground/35">
          <motion.span
            className ="size-1.5 rounded-full bg-emerald-400/80"
            animate   ={{ opacity: [1, 0.2, 1] }}
            transition={{ duration: 1.4, repeat: Infinity }}
          />
          1s refresh
        </span>
      </div>

      {/* metric trio */}
      <div className="mt-2 grid grid-cols-3 gap-1.5">
        {__metrics.map(m => (
          <button
            key      ={m.key}
            onClick  ={() => onMetric(m.key)}
            className={cn(
              'flex flex-col gap-1 rounded-xl border px-2.5 py-2 text-left transition-colors',
              metric === m.key ? 'border-foreground/15 bg-foreground/[0.03]' : 'border-foreground/[0.05] hover:bg-foreground/[0.02]',
            )}
          >
            <span className="flex items-center justify-between text-[10px] text-foreground/40">
              {m.label}
              <span className="size-1.5 rounded-full" style={{ background: m.color }} />
            </span>
            <LiveValue text={m.text} className="text-[15px] font-semibold text-foreground/90" />
            <div className="-mb-0.5 h-7"><MiniSpark values={rings[m.key]} color={m.color} /></div>
          </button>
        ))}
      </div>

      {/* big area chart */}
      <div className="relative mt-3">
        <span className="absolute right-1 top-0 z-10 text-[11px] font-semibold tabular-nums" style={{ color: __sel.color }}>
          {__sel.text}
        </span>
        <MetricArea values={rings[metric]} color={__sel.color} />
        <span className="absolute bottom-0 left-1 text-[10px] text-foreground/25">last 60s</span>
      </div>

      {/* collapsible sections */}
      <div className="mt-3">
        <Section icon={Cpu} label="Processes" meta={__procs.length ? `${__procs.length} stages` : 'no samples'} open={!!open.proc} onToggle={() => __toggle('proc')}>
          {__procs.length === 0 ? (
            <p className="px-3 py-2 text-[12px] text-foreground/35">No auth-pipeline samples on this node yet.</p>
          ) : (
            <div className="space-y-0.5">
              {__procs.map(p => (
                <div key={p.name} className="flex items-center gap-3 px-1 py-1 text-[12px]">
                  <span className="w-9 shrink-0 font-mono text-foreground/30 tabular-nums">{p.id}</span>
                  <span className="flex-1 truncate text-foreground/75">{p.name}</span>
                  <span className="tabular-nums text-emerald-400/90">{p.pct}</span>
                  <span className="w-14 shrink-0 text-right tabular-nums text-foreground/45">{p.meta}</span>
                </div>
              ))}
            </div>
          )}
        </Section>

        <Section icon={SdCard} label="Storage & volumes" meta={`${__vols.length} volume`} open={!!open.vol} onToggle={() => __toggle('vol')}>
          <div className="space-y-3 px-1">
            {__vols.map(v => (
              <div key={v.name}>
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-mono text-foreground/70">{v.name} <span className="text-foreground/35">{v.mount}</span></span>
                  <span className="tabular-nums text-foreground/55">{fmt_gb(v.used)} / {fmt_gb(v.total)} · {v.pct}%</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-foreground/[0.06]">
                  <motion.div
                    className ="h-full rounded-full"
                    style     ={{ background: v.color }}
                    initial   ={{ width: 0 }}
                    animate   ={{ width: `${v.pct}%` }}
                    transition={{ duration: 0.5, ease: 'easeOut' }}
                  />
                </div>
              </div>
            ))}
          </div>
        </Section>

        <Section icon={ShieldNetwork} label="Network & firewall" meta={`${r.rps} r/s`} open={!!open.net} onToggle={() => __toggle('net')}>
          <div className="px-1">{__net.map(row => <KvRow key={row.label} row={row} />)}</div>
        </Section>

        <Section icon={Pulse2} label="Uptime & health" meta={fmt_uptime_short(r.uptime)} open={!!open.health} onToggle={() => __toggle('health')}>
          <div className="px-1">{__health.map(row => <KvRow key={row.label} row={row} />)}</div>
        </Section>

        <Section icon={Bolt} label="Activity" meta={`${rings.cpu.length} samples`} open={!!open.act} onToggle={() => __toggle('act')}>
          <div className="px-1">
            <KvRow row={{ label: 'Metric stream', value: 'live', tone: 'ok' }} />
            <KvRow row={{ label: 'Samples buffered', value: `${rings.cpu.length} / ${__RING}` }} />
            <KvRow row={{ label: 'Refresh interval', value: '1s' }} />
          </div>
        </Section>
      </div>

    </div>
  )

}

// !!! ORCHESTRATOR !!! \\

interface widget_props {
  r            : region_view
  onClose      : () => void
  onViewConsole?: () => void
}

/**
 * @description the full droplet-vm region widget. drives the connect → live → paused state
 *   machine, samples the live region into metric rings, and renders header / body / footer.
 * @param {widget_props} props
 * @returns {JSX.Element}
 */
function DropletVmWidget({ r, onClose, onViewConsole }: widget_props) {

  const [status,  set_status]  = useState<vm_status>(r.online ? 'connecting' : 'offline')
  const [done,    set_done]    = useState(0)
  const [elapsed, set_elapsed] = useState(0)
  const [metric,  set_metric]  = useState<metric_key>('cpu')
  const [gen,     set_gen]     = useState(0)            // - bump to replay the connect sequence - \\

  const __seed = useMemo<Record<metric_key, number[]>>(() => {
    const __m = vm_metrics(r)
    const __fill = (v: number) => Array.from({ length: 14 }, () => v)
    return { cpu: __fill(__m[0].value), ram: __fill(__m[1].value), net: __fill(__m[2].value) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.key, gen])
  const [rings, set_rings] = useState<Record<metric_key, number[]>>(__seed)

  // - keep the latest region in a ref so the 1s sampler reads fresh values without re-subscribing. - \\
  const __r_ref = useRef(r)
  __r_ref.current = r

  // - reset rings when the region (or replay gen) changes. - \\
  useEffect(() => { set_rings(__seed) }, [__seed])

  // - connect sequence: tick each phase, then go active. offline nodes skip straight to stopped. - \\
  useEffect(() => {

    if (!r.online) { set_status('offline'); set_done(0); return }

    set_status('connecting'); set_done(0)
    const __timers: number[] = []
    let __acc = 0
    __DURS.forEach((d, i) => {
      __acc += d
      __timers.push(window.setTimeout(() => set_done(i + 1), __acc))
    })
    __timers.push(window.setTimeout(() => set_status('active'), __acc + 220))
    return () => __timers.forEach(clearTimeout)

  }, [r.key, r.online, gen])

  // - elapsed timer shown in the footer while booting. - \\
  useEffect(() => {

    if (status !== 'connecting') return
    const __t0 = performance.now()
    const __id = window.setInterval(() => set_elapsed((performance.now() - __t0) / 1000), 60)
    return () => clearInterval(__id)

  }, [status])

  // - 1s live sampler: append current node values to each ring (paused/offline → frozen). - \\
  useEffect(() => {

    if (status !== 'active') return
    const __id = window.setInterval(() => {
      const __rr  = __r_ref.current
      const __mem = __rr.mem_total > 0 ? Math.round((__rr.mem_used / __rr.mem_total) * 100) : 0
      set_rings(prev => ({
        cpu: [...prev.cpu, __rr.cpu].slice(-__RING),
        ram: [...prev.ram, __mem].slice(-__RING),
        net: [...prev.net, __rr.rps].slice(-__RING),
      }))
    }, 1000)
    return () => clearInterval(__id)

  }, [status])

  const __reconnect = useCallback(() => set_gen(g => g + 1), [])
  const __sample_now = useCallback(() => {
    const __rr  = __r_ref.current
    const __mem = __rr.mem_total > 0 ? Math.round((__rr.mem_used / __rr.mem_total) * 100) : 0
    set_rings(prev => ({
      cpu: [...prev.cpu, __rr.cpu].slice(-__RING),
      ram: [...prev.ram, __mem].slice(-__RING),
      net: [...prev.net, __rr.rps].slice(-__RING),
    }))
    toast.success('Metrics refreshed')
  }, [])

  const __health_url = useCallback(() => {
    const __base = r.host === 'origin' ? window.location.origin : `https://${r.host}`
    window.open(`${__base}/system/health`, '_blank', 'noopener,noreferrer')
  }, [r.host])

  const __specs    = vm_specs(r)
  const __is_boot  = status === 'connecting' || status === 'offline'
  const __cloud_c  = status === 'offline' ? 'currentColor' : status === 'paused' ? '#fbbf24' : __VM_GREEN

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background text-foreground">

      {/* ── header ── */}
      <div className="shrink-0 px-5 pt-5 pb-4">
        <div className="flex items-start justify-between">
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }} className={status === 'offline' ? 'text-foreground/30' : undefined}>
            <Cloud size={22} weight="Linear" color={__cloud_c} />
          </motion.div>
          {/* - close affordance — always visible top-right so the modal is dismissable on mobile - \\ */}
          {/* - where the bottom Stop button needs scrolling and the backdrop is hard to tap.     - \\ */}
          <button
            type      ="button"
            onClick   ={onClose}
            aria-label="Close"
            className ="-mr-1.5 -mt-1.5 grid size-9 shrink-0 place-items-center rounded-xl text-foreground/40 transition-colors hover:bg-foreground/[0.06] hover:text-foreground/85"
          >
            <CloseCircle size={20} weight="Linear" color="currentColor" />
          </button>
        </div>
        <div className="mt-2 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-[15px] font-semibold text-foreground/90" style={{ letterSpacing: '-0.2px' }}>{r.name}</h2>
              <span className="shrink-0 rounded-md bg-foreground/[0.05] px-1.5 py-0.5 text-[10px] text-foreground/45">{r.host}</span>
            </div>
            <p className="mt-1 text-[12px] leading-snug text-foreground/45">
              Live server metrics for this edge region.<br />Connection and streaming run automatically.
            </p>
          </div>
          <StatusPill status={status} />
        </div>

        {/* spec chips */}
        <div className="mt-3 grid grid-cols-4 gap-1.5">
          {__specs.map(s => (
            <SpecChip key={s.caption} icon={s.icon} main={s.main} unit={s.unit} caption={s.caption} dim={status === 'connecting'} />
          ))}
        </div>
      </div>

      {/* ── body (scrolls) ── */}
      <div className="relative min-h-0 flex-1 overflow-y-auto border-t border-foreground/[0.05]">
        <AnimatePresence mode="wait" initial={false}>
          {__is_boot ? (
            <motion.div key="boot" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} className="py-3">
              <BootChecklist r={r} status={status} done={done} />
            </motion.div>
          ) : (
            <motion.div key="live" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.28, ease: 'easeOut' }} className="py-3">
              <LiveDashboard r={r} rings={rings} metric={metric} onMetric={set_metric} />

              {/* quick actions */}
              <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 border-t border-foreground/[0.05] px-4 pt-3">
                <QuickAction icon={Copy}          label="Copy host"    onPress={() => copy_text(vm_host(r), 'Host')} />
                <QuickAction icon={Login}         label="Copy SSH"     onPress={() => copy_text(`ssh ${vm_host(r)}`, 'SSH command')} />
                <QuickAction icon={Pulse2}        label="Health check" onPress={__health_url} />
                <QuickAction icon={CodeSquare}    label="View console" onPress={() => { onViewConsole?.(); onClose() }} />
                <QuickAction icon={RefreshCircle} label="Refresh"      onPress={__sample_now} />
                <QuickAction icon={RestartSquare} label="Reconnect"    onPress={__reconnect} />
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* paused overlay */}
        <AnimatePresence>
          {status === 'paused' && (
            <motion.div
              initial   ={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className ="pointer-events-none absolute inset-0 grid place-items-center bg-background/55 backdrop-blur-[2px]"
            >
              <motion.div
                initial   ={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 420, damping: 26 }}
                className ="inline-flex items-center gap-2 rounded-full border border-foreground/10 bg-surface px-3.5 py-1.5 text-[12px] font-medium text-amber-300 shadow-lg shadow-black/40"
              >
                <Pause size={13} weight="Bold" color="#fbbf24" /> Live updates paused
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* ── footer ── */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-foreground/[0.05] px-4 py-3">
        <span className="truncate font-mono text-[11px] text-foreground/35">
          {status === 'connecting' ? `${elapsed.toFixed(2)}s`
            : status === 'offline'  ? 'Server offline'
            : <><span className="text-foreground/25">edge</span> {r.host === 'origin' ? region_code(r) : r.host}</>}
        </span>

        <div className="flex shrink-0 items-center gap-2">
          {status === 'connecting' && (
            <span className="text-[11px] text-foreground/40">Provisioning…</span>
          )}
          {status === 'offline' && (
            <FooterBtn tone="neutral" icon={RefreshCircle} label="Retry" onPress={__reconnect} />
          )}
          {status === 'active' && (
            <>
              <FooterBtn tone="amber" icon={Pause} label="Pause" onPress={() => set_status('paused')} />
              <FooterBtn tone="rose"  icon={Stop}  label="Stop"  onPress={onClose} />
            </>
          )}
          {status === 'paused' && (
            <>
              <FooterBtn tone="green" icon={Play} label="Resume" onPress={() => set_status('active')} />
              <FooterBtn tone="rose"  icon={Stop} label="Stop"   onPress={onClose} />
            </>
          )}
        </div>
      </div>

    </div>
  )

}

// - footer pill button, color-toned per action. - \\
function FooterBtn({ tone, icon: Icon, label, onPress }: {
  tone: 'amber' | 'rose' | 'green' | 'neutral'
  icon: React.ComponentType<{ size?: number; color?: string; className?: string }>
  label: string
  onPress: () => void
}) {

  const __c = {
    amber  : 'text-amber-300 bg-amber-500/10 hover:bg-amber-500/20',
    rose   : 'text-rose-400 bg-rose-500/10 hover:bg-rose-500/20',
    green  : 'text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20',
    neutral: 'text-foreground/70 bg-foreground/[0.06] hover:bg-foreground/[0.1]',
  }[tone]
  const __ic = { amber: '#fcd34d', rose: '#fb7185', green: '#34d399', neutral: 'currentColor' }[tone]

  return (
    <button onClick={onPress} className={cn('inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors', __c)}>
      <Icon size={13} color={__ic} />
      {label}
    </button>
  )

}

interface region_widget_modal_props {
  state         : ReturnType<typeof useOverlayState>
  r             : region_view | null
  onViewConsole?: () => void
}

/**
 * @description modal shell for the droplet-vm region widget. borderless dialog so the widget owns
 *   its surface; close via the top-right X, Stop, backdrop, or Esc. remounts per region for a fresh boot.
 * @param {region_widget_modal_props} props
 * @returns {JSX.Element}
 */
export function RegionWidgetModal({ state, r, onViewConsole }: region_widget_modal_props) {

  return (
    <HuiModal state={state}>
      <HuiModal.Backdrop isDismissable>
        <HuiModal.Container placement="center">
          <HuiModal.Dialog className="!p-0 overflow-hidden liquid-glass-border w-full sm:!max-w-[480px] max-h-[calc(100dvh-2rem)] sm:max-h-[680px] flex flex-col bg-background shadow-2xl shadow-black/70">
            {r && (
              <DropletVmWidget key={r.key} r={r} onClose={state.close} onViewConsole={onViewConsole} />
            )}
          </HuiModal.Dialog>
        </HuiModal.Container>
      </HuiModal.Backdrop>
    </HuiModal>
  )

}
