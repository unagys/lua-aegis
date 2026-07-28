'use client'

// - lua-aegis rewards page — checkpoint analytics + reward management - \\
import { useState, useEffect, useCallback } from 'react'
import Image                   from 'next/image'
import { BarChart, Bar,
         PieChart, Pie, Cell,
         XAxis,
         CartesianGrid,
         Tooltip as RechartsTooltip,
         ResponsiveContainer }  from 'recharts'
import { ChartContainer,
         type ChartConfig }     from '@/components/ui/chart'
import { Table }               from '@hui-component/table'
import { Gift,
         CheckCircle,
         CloseCircle,
         UserRounded,
         ForbiddenCircle,
         TrashBinTrash,
         AltArrowUp,
         AltArrowDown,
         AddCircle,
         Copy,
         LinkRound,
         PenNewSquare,
         Hourglass }             from '@solar-icons/react'
import { cn, csrf_fetch }             from '@/lib/utils'
import { public_asset_path }          from '@/lib/public_asset_url'
import { toast }                     from '@hui-component/toast'
import { Card }                      from '@hui-component/card'
import { Button }                    from '@hui-component/button'
import { Tabs }                 from '@hui-component/tabs'
import { AppModal,
         useOverlayState }      from '@hui-component/modal'
import { Dropdown, Label }      from '@hui-component/dropdown'
import { Input }               from '@hui-component/input'
import { ProgressCircle }      from '@hui-component/progress'
import { useSession }           from '@/components/layout/layout_components'
import { usePreviewSeed }       from '@/components/marketing/preview_seed'
import { useWorkspace }         from '@/components/layout/workspace_provider'
import { EditRewardModal }      from '@/app/(dashboard)/rewards/elements/edit_reward_modal'
import { CreateCheckpointModal,
         EditCheckpointModal }  from '@/app/(dashboard)/rewards/elements/edit_checkpoint_modal'
import { RegionMap }            from '@/app/(dashboard)/rewards/elements/region_map'
import { RewardsBetaInfoModal,
         useRewardsBetaModalOnFirstVisit } from '@/app/(dashboard)/rewards/elements/beta_info_modal'
import type { rewards_response,
              reward_chart_day,
              reward_region_stat,
              reward_pie_stat,
              reward_settings,
              account_plan }     from '@/models'
import { plan_checkpoint_cap,
         plan_registered_visitors_cap } from '@/lib/plan_limits'

// !!! LOCAL INTERFACES !!! \\

interface reward_item {
  id             : string
  name           : string
  link           : string
  uuid           : string
  active         : boolean
  start_token    : string                                   // - 32-hex; first path segment of /ads/callback/<X>/<Y> - \\
  settings       : reward_settings
  target_project : { uuid: string; name: string } | null
}

interface checkpoint_item {
  id            : string
  reward_id     : string
  order         : number
  checkpoint    : string
  url           : string
  provider      : string
  provider_token: string
  finish_token  : string                                  // - 32-hex; second path segment of /ads/callback/<X>/<Y> - \\
  anti_bypass   : boolean
  flags         : Record<string, unknown>                 // - per-provider sub-flags (Lootlabs.lootlabs_advanced, ...) - \\
  completed     : number
  canceled      : number
  avg_time_s    : number
}

interface chart_state {
  bar_data   : reward_chart_day[]
  pie_result : reward_pie_stat[]
  top_region : reward_region_stat[]
  tab_type   : reward_pie_stat[]
  vpn        : reward_pie_stat[]
  browser    : reward_pie_stat[]
  stats: {
    registered : number
    completed  : number
    canceled   : number
    blacklisted: number
  }
}

// !!! CHART CONFIGS !!! \\

const __bar_config: ChartConfig = {
  finished: { label: 'Finished', color: '#8b5cf6' },
  canceled: { label: 'Canceled', color: '#f43f5e' },
}

const __pie_result_colors = ['#8b5cf6', '#f43f5e']
const __pie_tab_colors    = ['#06b6d4', '#f59e0b']
const __pie_vpn_colors    = ['#10b981', '#f43f5e']
const __pie_browser_colors= ['#3b82f6', '#e879f9', '#f59e0b', '#06b6d4', '#6b7280']

// !!! PROVIDER ICONS !!! \\
// - filename map for /public/assets/rewards/*. picked at render time from cp.provider so   - \\
// - editing a checkpoint's provider in the modal flips the table icon on next refetch.    - \\
// - covers every active provider that ships a PNG. Demo and any unknown value render as a       - \\
// - neutral gray placeholder instead of mistakenly showing the Linkvertise icon.                - \\

const __provider_icons: Record<string, string> = {
  'Linkvertise': public_asset_path('/assets/rewards/linkvertise.reward.png'),
  'Work.ink'   : public_asset_path('/assets/rewards/workink.reward.png'),
  'Lootlabs'   : public_asset_path('/assets/rewards/lootlabs.reward.png'),
  'Lockr.so'   : public_asset_path('/assets/rewards/lockr.reward.png'),
  'Shrtfly'    : public_asset_path('/assets/rewards/shrtfly.reward.png'),
  'ShortJambo' : public_asset_path('/assets/rewards/shortjambo.reward.png'),
  'Cuty.io'    : public_asset_path('/assets/rewards/cutyio.reward.png'),
  'ShrinkEarn' : public_asset_path('/assets/rewards/shrinkearn.reward.png'),
  'Rinku.pro'  : public_asset_path('/assets/rewards/rinkupro.reward.png'),
  'BstShrt'    : public_asset_path('/assets/rewards/bstshrt.png'),
}

// !!! BROWSER OPTIONS !!! \\

const __browser_options = [
  { id: 'Chrome',  name: 'Chrome'  },
  { id: 'Firefox', name: 'Firefox' },
  { id: 'Safari',  name: 'Safari'  },
  { id: 'Edge',    name: 'Edge'    },
  { id: 'Opera',   name: 'Opera'   },
  { id: 'Brave',   name: 'Brave'   },
  { id: 'Vivaldi', name: 'Vivaldi' },
  { id: 'Arc',     name: 'Arc'     },
] as const

// !!! COUNTRY OPTIONS !!! \\
// - exported so region_map.tsx can resolve flag + display name for the alpha-2 codes the API - \\
// - returns in `top_region`. duplicate copy in edit_reward_modal.tsx kept until both modals    - \\
// - finish migrating to a shared source.                                                       - \\

export const __country_options = [
  { code: 'AR', name: 'Argentina',     flag: '🇦🇷' },
  { code: 'AU', name: 'Australia',     flag: '🇦🇺' },
  { code: 'AT', name: 'Austria',       flag: '🇦🇹' },
  { code: 'BE', name: 'Belgium',       flag: '🇧🇪' },
  { code: 'BR', name: 'Brazil',        flag: '🇧🇷' },
  { code: 'CA', name: 'Canada',        flag: '🇨🇦' },
  { code: 'CL', name: 'Chile',         flag: '🇨🇱' },
  { code: 'CN', name: 'China',         flag: '🇨🇳' },
  { code: 'CO', name: 'Colombia',      flag: '🇨🇴' },
  { code: 'CZ', name: 'Czech Republic',flag: '🇨🇿' },
  { code: 'DK', name: 'Denmark',       flag: '🇩🇰' },
  { code: 'EG', name: 'Egypt',         flag: '🇪🇬' },
  { code: 'FI', name: 'Finland',       flag: '🇫🇮' },
  { code: 'FR', name: 'France',        flag: '🇫🇷' },
  { code: 'DE', name: 'Germany',       flag: '🇩🇪' },
  { code: 'GH', name: 'Ghana',         flag: '🇬🇭' },
  { code: 'GR', name: 'Greece',        flag: '🇬🇷' },
  { code: 'HK', name: 'Hong Kong',     flag: '🇭🇰' },
  { code: 'HU', name: 'Hungary',       flag: '🇭🇺' },
  { code: 'IN', name: 'India',         flag: '🇮🇳' },
  { code: 'ID', name: 'Indonesia',     flag: '🇮🇩' },
  { code: 'IE', name: 'Ireland',       flag: '🇮🇪' },
  { code: 'IL', name: 'Israel',        flag: '🇮🇱' },
  { code: 'IT', name: 'Italy',         flag: '🇮🇹' },
  { code: 'JP', name: 'Japan',         flag: '🇯🇵' },
  { code: 'KE', name: 'Kenya',         flag: '🇰🇪' },
  { code: 'MY', name: 'Malaysia',      flag: '🇲🇾' },
  { code: 'MX', name: 'Mexico',        flag: '🇲🇽' },
  { code: 'NL', name: 'Netherlands',   flag: '🇳🇱' },
  { code: 'NZ', name: 'New Zealand',   flag: '🇳🇿' },
  { code: 'NG', name: 'Nigeria',       flag: '🇳🇬' },
  { code: 'NO', name: 'Norway',        flag: '🇳🇴' },
  { code: 'PK', name: 'Pakistan',      flag: '🇵🇰' },
  { code: 'PH', name: 'Philippines',   flag: '🇵🇭' },
  { code: 'PL', name: 'Poland',        flag: '🇵🇱' },
  { code: 'PT', name: 'Portugal',      flag: '🇵🇹' },
  { code: 'RO', name: 'Romania',       flag: '🇷🇴' },
  { code: 'RU', name: 'Russia',        flag: '🇷🇺' },
  { code: 'SA', name: 'Saudi Arabia',  flag: '🇸🇦' },
  { code: 'SG', name: 'Singapore',     flag: '🇸🇬' },
  { code: 'ZA', name: 'South Africa',  flag: '🇿🇦' },
  { code: 'KR', name: 'South Korea',   flag: '🇰🇷' },
  { code: 'ES', name: 'Spain',         flag: '🇪🇸' },
  { code: 'SE', name: 'Sweden',        flag: '🇸🇪' },
  { code: 'CH', name: 'Switzerland',   flag: '🇨🇭' },
  { code: 'TW', name: 'Taiwan',        flag: '🇹🇼' },
  { code: 'TH', name: 'Thailand',      flag: '🇹🇭' },
  { code: 'TR', name: 'Turkey',        flag: '🇹🇷' },
  { code: 'UA', name: 'Ukraine',       flag: '🇺🇦' },
  { code: 'AE', name: 'United Arab Emirates', flag: '🇦🇪' },
  { code: 'GB', name: 'United Kingdom',flag: '🇬🇧' },
  { code: 'US', name: 'United States', flag: '🇺🇸' },
  { code: 'VN', name: 'Vietnam',       flag: '🇻🇳' },
] as const

// !!! HELPER !!! \\

/**
 * @description formats seconds to human-readable duration string
 * @param {number} s - seconds
 * @returns {string}
 */
function fmt_time(s: number): string {
  if (s < 60)   return `${s} sec.`
  if (s < 3600) return `${Math.floor(s / 60)} min. ${s % 60} sec.`
  return `${Math.floor(s / 3600)} hr. ${Math.floor((s % 3600) / 60)} min.`
}

// !!! TOOLTIP !!! \\

/**
 * @description generic bar chart tooltip
 * @param active   - recharts active flag
 * @param payload  - recharts payload
 * @param label    - x-axis label
 * @returns {JSX.Element | null}
 */
function BarTooltip({
  active,
  payload,
  label,
}: {
  active ?: boolean
  payload?: { dataKey: string; value: number; color: string }[]
  label  ?: string
}) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-xl border border-foreground/[0.08] bg-surface-secondary px-3 py-2.5 shadow-xl text-xs min-w-[140px]">
      <p className="text-foreground/50 mb-1.5">{label}</p>
      {payload.map((p, i) => (
        <div key={i} className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-[2px] shrink-0" style={{ background: p.color }} />
          <span className="text-foreground/60">
            {__bar_config[p.dataKey as keyof typeof __bar_config]?.label ?? p.dataKey}
          </span>
          <span className="ml-auto font-medium text-foreground">{p.value.toLocaleString()}</span>
        </div>
      ))}
    </div>
  )
}

/**
 * @description generic pie chart tooltip
 * @param active   - recharts active flag
 * @param payload  - recharts payload
 * @returns {JSX.Element | null}
 */
function PieTooltip({
  active,
  payload,
}: {
  active ?: boolean
  payload?: { name: string; value: number; payload: { percent: number } }[]
}) {
  if (!active || !payload?.length) return null
  const p = payload[0]
  return (
    <div className="rounded-xl border border-foreground/[0.08] bg-surface-secondary px-3 py-2 shadow-xl text-xs">
      <span className="text-foreground/60">{p.name}</span>
      <span className="ml-3 font-medium text-foreground">{p.value.toLocaleString()}</span>
      <span className="ml-1.5 text-foreground/40">({(p.payload.percent * 100).toFixed(1)}%)</span>
    </div>
  )
}

// !!! PIE LEGEND !!! \\

/**
 * @description small legend row for pie charts
 * @param {{ items: { name: string; value: number; color: string }[] }} props
 * @returns {JSX.Element}
 */
function PieLegend({ items }: { items: { name: string; value: number; color: string }[] }) {
  const total = items.reduce((s, i) => s + i.value, 0)
  return (
    <div className="flex flex-col gap-1.5 mt-3">
      {items.map(item => (
        <div key={item.name} className="flex items-center gap-2 text-xs">
          <span className="w-2 h-2 rounded-[2px] shrink-0" style={{ background: item.color }} />
          <span className="text-foreground/60 flex-1">{item.name}</span>
          <span className="font-medium text-foreground">{item.value.toLocaleString()}</span>
          <span className="text-foreground/35 w-10 text-right">
            {total > 0 ? `${((item.value / total) * 100).toFixed(1)}%` : '—'}
          </span>
        </div>
      ))}
    </div>
  )
}

// - pie payloads always ship their category rows, so "no data" means every value is zero. - \\
const __pie_total = (rows: reward_pie_stat[]) => rows.reduce((s, r) => s + r.value, 0)

/**
 * @description placeholder shown in place of a chart when its dataset carries no values
 * @param {{ height: number }} props
 * @returns {JSX.Element}
 */
function ChartEmpty({ height }: { height: number }) {

  return (
    <div
      className="flex items-center justify-center text-xs text-foreground/25"
      style    ={{ height }}
    >
      no data yet
    </div>
  )

}

// !!! PAGE !!! \\

/**
 * @description full-page loading skeleton matching the rewards layout exactly
 * @returns {JSX.Element}
 */
function RewardsSkeleton() {
  const sk = 'rounded bg-foreground/[0.07] animate-pulse'

  const donut = (size: number, ring: number) => (
    <div
      className="mx-auto rounded-full animate-pulse border-foreground/[0.07]"
      style={{ width: size, height: size, borderWidth: ring }}
    />
  )

  const pie_legend = (rows: number) => (
    <div className="w-full flex flex-col gap-2 mt-4">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-2">
          <div className={cn(sk, 'w-2 h-2 rounded-[2px] shrink-0')} />
          <div className={cn(sk, 'h-3 flex-1')} />
          <div className={cn(sk, 'h-3 w-10')} />
          <div className={cn(sk, 'h-3 w-10')} />
        </div>
      ))}
    </div>
  )

  return (
    <div className="space-y-5">

      {/* - stat cards - */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <Card key={i}>
            <Card.Content className="flex flex-col gap-2 px-3 py-3">
              <div className="flex items-center gap-1.5">
                <div className={cn(sk, 'w-3.5 h-3.5 shrink-0')} />
                <div className={cn(sk, 'h-3 w-28')} />
              </div>
              <div className={cn(sk, 'h-9 w-20 mt-1')} />
            </Card.Content>
          </Card>
        ))}
      </div>

      {/* - row 1: bar chart + completion rate pie - */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">

        <Card className="xl:col-span-2">
          <Card.Header>
            <div className="flex items-start justify-between w-full gap-3">
              <div className="flex flex-col gap-2">
                <div className={cn(sk, 'h-4 w-44')} />
                <div className={cn(sk, 'h-3 w-56')} />
              </div>
              <div className={cn(sk, 'h-7 w-28 rounded-lg')} />
            </div>
          </Card.Header>
          <Card.Content className="flex flex-col gap-3">
            <div className={cn(sk, 'h-[220px] w-full rounded-xl')} />
            <div className="flex items-center gap-5 px-1">
              <div className={cn(sk, 'h-3 w-24')} />
              <div className={cn(sk, 'h-3 w-24')} />
              <div className={cn(sk, 'h-3 w-16 ml-auto')} />
            </div>
          </Card.Content>
        </Card>

        <Card>
          <Card.Header>
            <div className="flex flex-col gap-2">
              <div className={cn(sk, 'h-4 w-36')} />
              <div className={cn(sk, 'h-3 w-40')} />
            </div>
          </Card.Header>
          <Card.Content className="flex flex-col items-center">
            {donut(160, 28)}
            {pie_legend(2)}
          </Card.Content>
        </Card>

      </div>

      {/* - row 2: top region + tab type pie - */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">

        <Card className="xl:col-span-2">
          <Card.Header>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2">
                <div className={cn(sk, 'w-3.5 h-3.5 shrink-0')} />
                <div className={cn(sk, 'h-4 w-28')} />
              </div>
              <div className={cn(sk, 'h-3 w-48')} />
            </div>
          </Card.Header>
          <Card.Content className="flex flex-col gap-3">
            {/* - map placeholder: tall rectangle matching the choropleth's footprint - */}
            <div className={cn(sk, 'w-full h-[260px] rounded-xl')} />
            {/* - top-5 list placeholder under the map - */}
            <div className="flex flex-col gap-1.5">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="flex items-center gap-2">
                  <div className={cn(sk, 'w-4 h-3 shrink-0')} />
                  <div className={cn(sk, 'w-32 h-3 shrink-0')} />
                  <div className={cn(sk, 'flex-1 h-3')} />
                  <div className={cn(sk, 'w-10 h-3 shrink-0')} />
                </div>
              ))}
            </div>
          </Card.Content>
        </Card>

        <Card>
          <Card.Header>
            <div className="flex flex-col gap-2">
              <div className={cn(sk, 'h-4 w-20')} />
              <div className={cn(sk, 'h-3 w-36')} />
            </div>
          </Card.Header>
          <Card.Content className="flex flex-col items-center">
            {donut(136, 24)}
            {pie_legend(2)}
          </Card.Content>
        </Card>

      </div>

      {/* - row 3: vpn status + top browser - */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {[2, 5].map((legend_n, i) => (
          <Card key={i}>
            <Card.Header>
              <div className="flex flex-col gap-2">
                <div className={cn(sk, 'h-4 w-28')} />
                <div className={cn(sk, 'h-3 w-44')} />
              </div>
            </Card.Header>
            <Card.Content className="flex flex-col items-center">
              {donut(136, 24)}
              {pie_legend(legend_n)}
            </Card.Content>
          </Card>
        ))}
      </div>

      {/* - reward card skeleton - */}
      <Card>
        <Card.Header>
          <div className="flex items-center justify-between w-full gap-3">
            <div className="flex flex-col gap-1.5 min-w-0">
              <div className={cn(sk, 'h-4 w-40')} />
              <div className={cn(sk, 'h-3 w-72')} />
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className={cn(sk, 'h-8 w-28 rounded-lg')} />
              <div className={cn(sk, 'h-8 w-8 rounded-lg')} />
            </div>
          </div>
        </Card.Header>
        <Card.Content className="p-0">

          {/* - table header - */}
          <div
            className="flex items-center gap-4 px-4 border-b border-foreground/[0.05]"
            style={{ paddingTop: 12, paddingBottom: 12 }}
          >
            <div className={cn(sk, 'h-3 w-10 shrink-0')} />
            <div className={cn(sk, 'h-3 w-28')} />
            <div className={cn(sk, 'h-3 w-40')} />
            <div className={cn(sk, 'h-3 w-24')} />
            <div className="flex-1" />
            <div className={cn(sk, 'h-3 w-16')} />
          </div>

          {/* - table body rows - */}
          {[0, 1].map(i => (
            <div
              key      ={i}
              className="flex items-center gap-4 px-4 border-b border-foreground/[0.04]"
              style={{ paddingTop: 14, paddingBottom: 14 }}
            >
              <div className={cn(sk, 'h-4 w-4 shrink-0')} />
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <div className={cn(sk, 'w-9 h-9 rounded-lg shrink-0')} />
                <div className="flex flex-col gap-1.5">
                  <div className={cn(sk, 'h-3.5 w-32')} />
                  <div className={cn(sk, 'h-2.5 w-52')} />
                </div>
              </div>
              <div className="flex flex-col gap-1.5 shrink-0">
                <div className={cn(sk, 'h-3.5 w-20')} />
                <div className={cn(sk, 'h-1 w-32 rounded-full')} />
              </div>
              <div className={cn(sk, 'h-3 w-24 shrink-0')} />
              <div className="flex gap-1 shrink-0">
                <div className={cn(sk, 'h-7 w-7 rounded-md')} />
                <div className={cn(sk, 'h-7 w-7 rounded-md')} />
              </div>
              <div className="flex gap-1.5 ml-auto shrink-0">
                <div className={cn(sk, 'h-7 w-14 rounded-md')} />
                <div className={cn(sk, 'h-7 w-16 rounded-md')} />
              </div>
            </div>
          ))}

          {/* - final reward row - */}
          <div
            className="flex items-center gap-4 px-4"
            style={{ paddingTop: 14, paddingBottom: 14 }}
          >
            <div className={cn(sk, 'w-5 h-5 rounded-full shrink-0')} />
            <div className="flex flex-col gap-1.5">
              <div className={cn(sk, 'h-3.5 w-36')} />
              <div className={cn(sk, 'h-2.5 w-64 font-mono')} />
            </div>
          </div>

        </Card.Content>
      </Card>

    </div>
  )
}

/**
 * @description rewards page — checkpoint analytics, reward links, checkpoint order management
 * @returns {JSX.Element}
 */
export default function RewardsPage() {
  const { can } = useWorkspace()
  const can_manage_rewards = can('rewards_manage')
  // - marketing hero preview seed (null in the real app); drives the no-flicker initial loading below. - \\
  const __preview_seed = usePreviewSeed()
  const [bar_period,      set_bar_period]      = useState<'7d' | '14d' | '30d'>('14d')
  const [active_bar_idx,  set_active_bar_idx]  = useState<number | null>(null)
  const [checkpoints,     set_checkpoints]     = useState<checkpoint_item[]>([])
  const [rewards,         set_rewards]         = useState<reward_item[]>([])
  const [projects,        set_projects]        = useState<{ uuid: string; name: string }[]>([])
  const [postback_token,  set_postback_token]  = useState<string | null>(null)
  const [plan,            set_plan]            = useState<account_plan>('free')
  const [loading,         set_loading]         = useState(!__preview_seed?.rewards)
  const [charts,          set_charts]          = useState<chart_state>({
    bar_data   : [],
    pie_result : [],
    top_region : [],
    tab_type   : [],
    vpn        : [],
    browser    : [],
    stats: { registered: 0, completed: 0, canceled: 0, blacklisted: 0 },
  })

  const { user } = useSession()

  // - load (or reload) full rewards_response from the backend. used by useEffect on mount  - \\
  // - and by every mutation onPress to reconcile authoritative state after a write.        - \\
  const refetch = useCallback(async () => {
    let d: rewards_response
    if (__preview_seed?.rewards) {
      d = __preview_seed.rewards
    } else {
      if (!user?.sub) return
      try {
        const res = await fetch(`/api/v3/rewards/${user.sub}`)
        const env = await res.json() as { success: boolean; data: rewards_response }
        if (!env.success || !env.data) return
        d = env.data
      } catch { return }
    }

    {
      // - map rewards - \\
      set_rewards(d.rewards.map(rw => ({
        id            : rw.uuid,
        name          : rw.name,
        link          : rw.link,
        uuid          : rw.uuid,
        active        : rw.active,
        start_token   : rw.start_token,
        settings      : rw.settings,
        target_project: rw.target_project ?? null,
      })))

      // - capture the per-owner postback token (used by the Lootlabs panel in the modal) - \\
      set_postback_token(d.account?.postback_token ?? null)
      set_plan(d.account?.plan ?? 'free')

      // - map projects - \\
      set_projects(d.projects.map(p => ({ uuid: p.uuid, name: p.name })))

      // - map checkpoints flat list from all rewards - \\
      const all_cps: checkpoint_item[] = d.rewards.flatMap(rw =>
        rw.checkpoints.map((cp, i) => ({
          id            : cp.uuid,
          reward_id     : rw.uuid,
          order         : i + 1,
          checkpoint    : cp.name,
          url           : cp.url,
          provider      : cp.provider,
          provider_token: cp.settings.token,
          finish_token  : cp.finish_token,
          anti_bypass   : cp.settings.anti_bypass,
          flags         : cp.settings.flags ?? {},
          completed     : cp.stats.completed,
          canceled      : cp.stats.canceled,
          avg_time_s    : cp.stats.avg_time,
        }))
      )
      set_checkpoints(all_cps)

      // - map chart + analytics state - \\
      const a = d.analytics
      set_charts({
        bar_data  : a.chart_activity,
        pie_result: [
          { name: 'Finished', value: a.total_completed },
          { name: 'Canceled', value: a.canceled        },
        ],
        top_region: a.top_region,
        tab_type  : a.tab_type,
        vpn       : a.vpn_status,
        browser   : a.top_browser,
        stats: {
          registered : a.registered_visitor,
          completed  : a.total_completed,
          canceled   : a.canceled,
          blacklisted: a.blacklisted,
        },
      })
    }
  }, [user?.sub, __preview_seed])

  useEffect(() => {
    // - preview: seed maps synchronously → no skeleton toggle (avoids the loaded→skeleton flicker). - \\
    if (__preview_seed?.rewards) { refetch(); set_loading(false); return }
    if (!user?.sub) return
    set_loading(true)
    refetch().finally(() => set_loading(false))
  }, [user?.sub, refetch, __preview_seed])

  const [del_cp,                set_del_cp]               = useState<checkpoint_item | null>(null)
  const [del_rw,                set_del_rw]               = useState<reward_item | null>(null)
  const [edit_rw,               set_edit_rw]              = useState<reward_item | null>(null)
  const [edit_cp,               set_edit_cp]              = useState<checkpoint_item | null>(null)

  // - which reward a new checkpoint attaches to. the modal owns its own form state. - \\
  const [create_cp_reward_id, set_create_cp_reward_id] = useState<string | null>(null)

  const create_cp_state = useOverlayState()
  const create_rw_state = useOverlayState()
  const del_cp_state    = useOverlayState()
  const del_rw_state    = useOverlayState()
  const edit_rw_state   = useOverlayState()
  const edit_cp_state   = useOverlayState()
  const beta_info_state = useOverlayState()

  // - one-time beta info modal · localStorage-gated so returning users aren't nagged - \\
  useRewardsBetaModalOnFirstVisit(beta_info_state)

  const [create_rw_name,       set_create_rw_name]       = useState('')
  const [create_rw_project_id, set_create_rw_project_id] = useState<string | null>(null)

  // - derive period-sliced bar data from api response - \\
  const bar_data = bar_period === '7d'
    ? charts.bar_data.slice(-7)
    : bar_period === '14d'
    ? charts.bar_data.slice(-14)
    : charts.bar_data

  const total_finished = charts.pie_result[0]?.value ?? 0
  const total_canceled = charts.pie_result[1]?.value ?? 0
  const region_total   = charts.top_region.reduce((s, r) => s + r.count, 0)

  // - the activity chart always has date buckets, so emptiness is measured on the values. - \\
  const bar_total = bar_data.reduce((s, d) => s + d.finished + d.canceled, 0)

  // - move checkpoint order within its reward group only - \\
  const move_cp = async (id: string, dir: 'up' | 'down') => {
    if (!user?.sub) return
    const cp = checkpoints.find(c => c.id === id)
    if (!cp) return
    const group = checkpoints.filter(c => c.reward_id === cp.reward_id).sort((a, b) => a.order - b.order)
    const idx   = group.findIndex(c => c.id === id)
    if (dir === 'up'   && idx === 0)                  return
    if (dir === 'down' && idx === group.length - 1)   return
    const swap = dir === 'up' ? idx - 1 : idx + 1
    const reordered = [...group]
    ;[reordered[idx], reordered[swap]] = [reordered[swap], reordered[idx]]

    // - optimistic local renumber - \\
    const __prev_checkpoints = checkpoints
    const new_orders         = new Map(reordered.map((c, i) => [c.id, i + 1]))
    set_checkpoints(prev => prev.map(c =>
      new_orders.has(c.id) ? { ...c, order: new_orders.get(c.id)! } : c
    ))

    // - revert local order if server rejects so the UI doesn't lie about persisted state. - \\
    const res = await csrf_fetch(`/api/v3/rewards/${user.sub}/${cp.reward_id}/checkpoints/reorder`, {
      method : 'POST',
      headers: { 'content-type': 'application/json' },
      body   : JSON.stringify({ checkpoint_ids: reordered.map(c => c.id) }),
    }).catch(() => null)
    if (!res || !res.ok) {
      set_checkpoints(__prev_checkpoints)
      toast.danger('Failed to save new order')
      return
    }
    await refetch()
  }

  return (
    <div className="space-y-5">

      {/* - page header - */}
      <div className="flex items-center gap-2.5">
        <Gift size={18} className="text-foreground/50" color="currentColor" />
        <span className="text-base font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
          Rewards
        </span>
      </div>

      {/* - one-time beta-info modal · auto-opens on first visit, dismissal persisted in localStorage. - */}
      {/* -  suppressed in the marketing preview (it would cover the inert demo with no way to dismiss).  - */}
      {!__preview_seed?.rewards && <RewardsBetaInfoModal state={beta_info_state} />}

      {/* - loading skeleton - */}
      {loading && <RewardsSkeleton />}

      {!loading && (<>

      {/* - stat cards. Registered Visitor card carries plan-cap progress (Starter 125k, others 200k). - */}
      {(() => {
        const __rv_cap = plan_registered_visitors_cap(plan)
        const __rv_now = charts.stats.registered
        const __rv_pct = __rv_cap > 0 ? Math.min(100, (__rv_now / __rv_cap) * 100) : 0

        const __cards: Array<{
          label    : string
          value    : string
          icon     : React.ReactNode
          accent   : boolean
          progress?: { pct: number; cap: number }
        }> = [
          {
            label   : 'Registered Visitor',
            value   : __rv_now.toLocaleString(),
            icon    : <UserRounded     size={14} color="#8b5cf6" />,
            accent  : true,
            progress: __rv_cap > 0 ? { pct: __rv_pct, cap: __rv_cap } : undefined,
          },
          { label: 'Total Completed',     value: charts.stats.completed.toLocaleString(),   icon: <CheckCircle     size={14} color="#10b981" />, accent: false },
          { label: 'Canceled Checkpoint', value: charts.stats.canceled.toLocaleString(),    icon: <CloseCircle     size={14} color="#f59e0b" />, accent: false },
          { label: 'Blacklisted Visitor', value: charts.stats.blacklisted.toLocaleString(), icon: <ForbiddenCircle size={14} color="#f43f5e" />, accent: false },
        ]

        return (
          <div className={cn('grid gap-3', __preview_seed ? 'grid-cols-4' : 'grid-cols-2 xl:grid-cols-4')}>
            {__cards.map(card => (
              <Card key={card.label} className={cn('relative overflow-hidden', card.accent && 'border-violet-500/20')}>
                <Card.Content className="flex flex-col gap-2 px-3 py-3">
                  <div className="flex items-center gap-1.5">
                    {card.icon}
                    <span className="text-xs text-foreground/40">{card.label}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={cn(
                      'text-[2rem] font-medium tracking-tight leading-none',
                      card.accent ? 'text-violet-300' : 'text-foreground',
                    )}>
                      {card.value}
                    </span>
                    {card.progress && (
                      <ProgressCircle
                        aria-label="Registered visitors against plan cap"
                        color    ="accent"
                        value    ={card.progress.pct}
                        // - small blue progress head sits at the top of the circle, so its visual mass    - \\
                        // - reads slightly high. nudge the whole circle down a few px to match the         - \\
                        // - perceived middle of the value digits next to it.                                 - \\
                        className="translate-y-1"
                      >
                        <ProgressCircle.Track>
                          <ProgressCircle.TrackCircle />
                          <ProgressCircle.FillCircle />
                        </ProgressCircle.Track>
                      </ProgressCircle>
                    )}
                  </div>
                </Card.Content>
              </Card>
            ))}
          </div>
        )
      })()}

      {/* - row 1: bar chart interactive + pie finished/canceled - */}
      <div className={cn('grid gap-4', __preview_seed ? 'grid-cols-3' : 'grid-cols-1 xl:grid-cols-3')}>

        {/* - bar chart (2/3 width) - */}
        <Card className={cn(__preview_seed ? 'col-span-2' : 'xl:col-span-2')}>
          <Card.Header>
            <div className="flex items-start justify-between w-full gap-3">
              <div>
                <Card.Title style={{ letterSpacing: '-0.3px' }}>Checkpoint Activity</Card.Title>
                <Card.Description className="mt-0.5">
                  Finished vs Canceled over time
                </Card.Description>
              </div>
              <Tabs selectedKey={bar_period} onSelectionChange={k => set_bar_period(k as typeof bar_period)}>
                <Tabs.ListContainer>
                  <Tabs.List
                    aria-label="Period"
                    className="w-fit overflow-hidden *:h-6 *:w-fit *:px-3 *:text-sm *:font-normal *:data-[selected=true]:text-accent-foreground"
                  >
                    <Tabs.Tab id="7d">7d<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
                    <Tabs.Tab id="14d">14d<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
                    <Tabs.Tab id="30d">30d<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
                  </Tabs.List>
                </Tabs.ListContainer>
              </Tabs>
            </div>
          </Card.Header>
          <Card.Content>
            {bar_total === 0 ? <ChartEmpty height={220} /> : (
            <ChartContainer config={__bar_config} className="h-[220px] w-full">
              <BarChart
                data={bar_data}
                barCategoryGap="30%"
                onMouseLeave={() => set_active_bar_idx(null)}
              >
                <CartesianGrid vertical={false} stroke="rgba(128,128,128,0.15)" />
                <XAxis
                  dataKey   ="date"
                  tick      ={{ fill: 'rgba(128,128,128,0.6)', fontSize: 10 }}
                  axisLine  ={false}
                  tickLine  ={false}
                  tickMargin={8}
                />
                <RechartsTooltip
                  content={<BarTooltip />}
                  cursor={{ fill: 'rgba(128,128,128,0.08)', radius: 4 }}
                />
                <Bar
                  dataKey   ="finished"
                  stackId   ="a"
                  fill      ="#8b5cf6"
                  maxBarSize={28}
                  onMouseEnter={(_, idx) => set_active_bar_idx(idx)}
                >
                  {bar_data.map((_, i) => (
                    <Cell
                      key  ={i}
                      fill ={active_bar_idx === null || active_bar_idx === i ? '#8b5cf6' : 'rgba(139,92,246,0.35)'}
                    />
                  ))}
                </Bar>
                <Bar
                  dataKey   ="canceled"
                  stackId   ="a"
                  fill      ="#f43f5e"
                  radius    ={[3, 3, 0, 0]}
                  maxBarSize={28}
                  onMouseEnter={(_, idx) => set_active_bar_idx(idx)}
                >
                  {bar_data.map((_, i) => (
                    <Cell
                      key  ={i}
                      fill ={active_bar_idx === null || active_bar_idx === i ? '#f43f5e' : 'rgba(244,63,94,0.35)'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ChartContainer>
            )}

            {/* - legend - */}
            <div className="flex items-center gap-5 mt-3 px-1 text-xs text-foreground/50">
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-[2px] bg-violet-500" />
                Finished
                <span className="text-foreground font-medium ml-1">{total_finished.toLocaleString()}</span>
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-[2px] bg-rose-500" />
                Canceled
                <span className="text-foreground font-medium ml-1">{total_canceled.toLocaleString()}</span>
              </span>
              <span className="ml-auto text-foreground/30">
                Total <span className="text-foreground/50 font-medium">{(total_finished + total_canceled).toLocaleString()}</span>
              </span>
            </div>
          </Card.Content>
        </Card>

        {/* - pie finished/canceled (1/3 width) - */}
        <Card>
          <Card.Header>
            <Card.Title style={{ letterSpacing: '-0.3px' }}>Completion Rate</Card.Title>
            <Card.Description className="mt-0.5">Finished vs Canceled</Card.Description>
          </Card.Header>
          <Card.Content>
            {__pie_total(charts.pie_result) === 0 ? <ChartEmpty height={180} /> : (
            <div className="flex justify-center">
              <ResponsiveContainer width="100%" height={180}>
                <PieChart>
                  <Pie
                    data            ={charts.pie_result}
                    cx              ="50%"
                    cy              ="50%"
                    innerRadius     ={52}
                    outerRadius     ={80}
                    paddingAngle    ={3}
                    dataKey         ="value"
                    nameKey         ="name"
                    strokeWidth     ={0}
                  >
                    {charts.pie_result.map((_, i) => (
                      <Cell key={i} fill={__pie_result_colors[i]} />
                    ))}
                  </Pie>
                  <RechartsTooltip content={<PieTooltip />} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            )}
            <PieLegend items={charts.pie_result.map((d, i) => ({ name: d.name, value: d.value, color: __pie_result_colors[i] }))} />
          </Card.Content>
        </Card>

      </div>

      {/* - row 2: top region (choropleth world map) + browser tab type - */}
      <div className={cn('grid gap-4', __preview_seed ? 'grid-cols-3' : 'grid-cols-1 xl:grid-cols-3')}>

        {/* - top region world map (2/3) — shared choropleth chart keyed on ISO alpha-2, same as - */}
        {/* - the overview page.                                                                   - */}
        {/* - RegionMap renders its own Card.Header (so its title aligns vertically with the Tab    - */}
        {/* - Type / Normal vs Incognito card next to it) + Card.Content. parent only supplies the  - */}
        {/* - <Card> shell.                                                                          - */}
        <Card className={cn(__preview_seed ? 'col-span-2' : 'xl:col-span-2')}>
          <RegionMap data={charts.top_region} />
        </Card>

        {/* - browser tab type pie (1/3) - */}
        <Card>
          <Card.Header>
            <Card.Title style={{ letterSpacing: '-0.3px' }}>Tab Type</Card.Title>
            <Card.Description className="mt-0.5">Normal vs Incognito</Card.Description>
          </Card.Header>
          <Card.Content>
            {__pie_total(charts.tab_type) === 0 ? <ChartEmpty height={160} /> : (
            <div className="flex justify-center">
              <ResponsiveContainer width="100%" height={160}>
                <PieChart>
                  <Pie
                    data        ={charts.tab_type}
                    cx          ="50%"
                    cy          ="50%"
                    innerRadius ={44}
                    outerRadius ={68}
                    paddingAngle={3}
                    dataKey     ="value"
                    nameKey     ="name"
                    strokeWidth ={0}
                  >
                    {charts.tab_type.map((_, i) => (
                      <Cell key={i} fill={__pie_tab_colors[i]} />
                    ))}
                  </Pie>
                  <RechartsTooltip content={<PieTooltip />} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            )}
            <PieLegend items={charts.tab_type.map((d, i) => ({ name: d.name, value: d.value, color: __pie_tab_colors[i] }))} />
          </Card.Content>
        </Card>

      </div>

      {/* - row 3: vpn status + top browser - */}
      <div className={cn('grid gap-4', __preview_seed ? 'grid-cols-2' : 'grid-cols-1 sm:grid-cols-2')}>

        {/* - vpn status pie - */}
        <Card>
          <Card.Header>
            <Card.Title style={{ letterSpacing: '-0.3px' }}>VPN Status</Card.Title>
            <Card.Description className="mt-0.5">Clean traffic vs VPN / Proxy</Card.Description>
          </Card.Header>
          <Card.Content>
            {__pie_total(charts.vpn) === 0 ? <ChartEmpty height={160} /> : (
            <div className="flex justify-center">
              <ResponsiveContainer width="100%" height={160}>
                <PieChart>
                  <Pie
                    data        ={charts.vpn}
                    cx          ="50%"
                    cy          ="50%"
                    innerRadius ={44}
                    outerRadius ={68}
                    paddingAngle={3}
                    dataKey     ="value"
                    nameKey     ="name"
                    strokeWidth ={0}
                  >
                    {charts.vpn.map((_, i) => (
                      <Cell key={i} fill={__pie_vpn_colors[i]} />
                    ))}
                  </Pie>
                  <RechartsTooltip content={<PieTooltip />} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            )}
            <PieLegend items={charts.vpn.map((d, i) => ({ name: d.name, value: d.value, color: __pie_vpn_colors[i] }))} />
          </Card.Content>
        </Card>

        {/* - top browser pie - */}
        <Card>
          <Card.Header>
            <Card.Title style={{ letterSpacing: '-0.3px' }}>Top Browser</Card.Title>
            <Card.Description className="mt-0.5">Browser distribution</Card.Description>
          </Card.Header>
          <Card.Content>
            {__pie_total(charts.browser) === 0 ? <ChartEmpty height={160} /> : (
            <div className="flex justify-center">
              <ResponsiveContainer width="100%" height={160}>
                <PieChart>
                  <Pie
                    data        ={charts.browser}
                    cx          ="50%"
                    cy          ="50%"
                    innerRadius ={44}
                    outerRadius ={68}
                    paddingAngle={3}
                    dataKey     ="value"
                    nameKey     ="name"
                    strokeWidth ={0}
                  >
                    {charts.browser.map((_, i) => (
                      <Cell key={i} fill={__pie_browser_colors[i]} />
                    ))}
                  </Pie>
                  <RechartsTooltip content={<PieTooltip />} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            )}
            <PieLegend items={charts.browser.map((d, i) => ({ name: d.name, value: d.value, color: __pie_browser_colors[i] }))} />
          </Card.Content>
        </Card>

      </div>

      {/* - per-reward cards: each reward shows its own checkpoint table + reward row - */}
      <div className="space-y-4">
        {rewards.map(rw => {
          const rw_checkpoints = checkpoints
            .filter(cp => cp.reward_id === rw.id)
            .sort((a, b) => a.order - b.order)

          const __cp_cap = plan_checkpoint_cap(plan)
          const __at_cap = rw_checkpoints.length >= __cp_cap

          return (
            <Card key={rw.id}>

              {/* - reward card header - */}
              <Card.Header>
                <div className="flex items-center justify-between w-full gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground/90" style={{ letterSpacing: '-0.2px' }}>{rw.name}</p>
                      <div className="flex items-center gap-1 mt-0.5">
                        <LinkRound size={10} className="text-foreground/20" color="currentColor" />
                        <span className="text-[11px] text-foreground/30 truncate">{rw.link}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {/* - "X / Y" checkpoints used per the plan cap. compact display next to the   - */}
                    {/* - add-checkpoint button. server enforces the same cap at POST in            - */}
                    {/* - v3.rewards_crud.controller.ts so the disable below is a UX hint, not the - */}
                    {/* - authoritative gate. ∞ for max plan.                                       - */}
                    <span className="text-[11px] text-foreground/35 tabular-nums">
                      {rw_checkpoints.length} / {__cp_cap === Infinity ? '∞' : __cp_cap}
                    </span>
                    {can_manage_rewards && <Button
                      variant   ="primary"
                      size      ="sm"
                      isDisabled={__at_cap}
                      onPress   ={() => {
                        set_create_cp_reward_id(rw.id)
                        create_cp_state.open()
                      }}
                    >
                      <span className="text-xl leading-none font-light">+</span>
                      Checkpoint
                    </Button>}
                    {can_manage_rewards && <Dropdown>
                      <Button isIconOnly variant="ghost" size="sm" aria-label="Reward actions">
                        <svg width="15" height="15" viewBox="0 0 15 15" fill="none">
                          <circle cx="3"   cy="7.5" r="1.3" fill="currentColor" opacity="0.45" />
                          <circle cx="7.5" cy="7.5" r="1.3" fill="currentColor" opacity="0.45" />
                          <circle cx="12"  cy="7.5" r="1.3" fill="currentColor" opacity="0.45" />
                        </svg>
                      </Button>
                      <Dropdown.Popover placement="bottom end">
                        <Dropdown.Menu>
                          <Dropdown.Item id="edit" textValue="Edit Reward" onAction={() => { set_edit_rw(rw); edit_rw_state.open() }}><Label>Edit Reward</Label></Dropdown.Item>
                          <Dropdown.Item id="delete" textValue="Delete Reward" variant="danger" onAction={() => { set_del_rw(rw); del_rw_state.open() }}><Label>Delete Reward</Label></Dropdown.Item>
                        </Dropdown.Menu>
                      </Dropdown.Popover>
                    </Dropdown>}
                  </div>
                </div>
              </Card.Header>

              <Card.Content className="p-0">
                <Table className="[&_td]:py-0 [&_th]:py-3 [&_td]:align-middle">
                  <Table.ScrollContainer>
                    <Table.Content aria-label="Checkpoints">
                      <Table.Header>
                        <Table.Column id="order" isRowHeader>Order</Table.Column>
                        <Table.Column id="checkpoint"       >Checkpoint</Table.Column>
                        <Table.Column id="stats"            >Completed / Cancelled</Table.Column>
                        <Table.Column id="avg_time"         >Avg. Time Spent</Table.Column>
                        <Table.Column id="move"             >{''}</Table.Column>
                        <Table.Column id="actions"          >{''}</Table.Column>
                      </Table.Header>
                      <Table.Body>
                        {rw_checkpoints.map((cp, i) => {
                          const total      = cp.completed + cp.canceled
                          const done_pct   = total > 0 ? Math.round((cp.completed / total) * 100) : 100
                          const cancel_pct = 100 - done_pct
                          return (
                            <Table.Row key={cp.id} id={cp.id}>

                              {/* - order - */}
                              <Table.Cell>
                                <span className="text-sm text-foreground/40 tabular-nums">{cp.order}</span>
                              </Table.Cell>

                              {/* - checkpoint name + url - */}
                              <Table.Cell>
                                <div className="py-3 flex items-center gap-3 min-w-0">
                                  {__provider_icons[cp.provider]
                                    ? (
                                      <Image
                                        src   ={__provider_icons[cp.provider]}
                                        alt   ={`${cp.provider} icon`}
                                        width ={36}
                                        height={36}
                                        className="rounded-lg shrink-0 object-cover"
                                      />
                                    )
                                    : (
                                      // - neutral placeholder for Demo + any unknown provider value - \\
                                      <div className="size-9 rounded-lg shrink-0 bg-default/30" />
                                    )}
                                  <div className="min-w-0">
                                    <p className="text-sm font-semibold text-foreground/85 whitespace-nowrap" style={{ letterSpacing: '-0.2px' }}>{cp.checkpoint}</p>
                                    <span className="text-[11px] text-foreground/30 mt-0.5 block max-w-[260px] truncate">{cp.url}</span>
                                  </div>
                                </div>
                              </Table.Cell>

                              {/* - completed / cancelled + ratio bar - */}
                              <Table.Cell>
                                <div className="py-3">
                                  <div className="flex items-center gap-1.5 text-sm font-semibold">
                                    <span className="text-emerald-400">{cp.completed.toLocaleString()}</span>
                                    <span className="text-foreground/20 font-normal">/</span>
                                    <span className={cn(
                                      cp.canceled === 0     ? 'text-foreground/25'
                                      : cancel_pct >= 20    ? 'text-rose-400'
                                      :                       'text-amber-400',
                                    )}>{cp.canceled.toLocaleString()}</span>
                                  </div>
                                  <div className="mt-1.5 h-1 w-32 rounded-full overflow-hidden flex bg-foreground/[0.06]">
                                    <div className="h-full bg-emerald-500" style={{ width: `${done_pct}%` }} />
                                    <div className="h-full bg-rose-500"    style={{ width: `${cancel_pct}%` }} />
                                  </div>
                                </div>
                              </Table.Cell>

                              {/* - avg time - */}
                              <Table.Cell>
                                <div className="flex items-center gap-1.5">
                                  <Hourglass size={12} className="text-foreground/30" color="currentColor" />
                                  <span className="text-xs text-foreground/50 whitespace-nowrap">{fmt_time(cp.avg_time_s)}</span>
                                </div>
                              </Table.Cell>

                              {/* - move up/down - */}
                              <Table.Cell>
                                <div className="flex items-center gap-1">
                                  <Button
                                    isIconOnly
                                    size     ="sm"
                                    variant  ="secondary"
                                    aria-label="Move up"
                                    isDisabled={!can_manage_rewards || i === 0}
                                    onPress  ={() => move_cp(cp.id, 'up')}
                                  >
                                    <AltArrowUp size={13} color="currentColor" />
                                  </Button>
                                  <Button
                                    isIconOnly
                                    size     ="sm"
                                    variant  ="secondary"
                                    aria-label="Move down"
                                    isDisabled={!can_manage_rewards || i === rw_checkpoints.length - 1}
                                    onPress  ={() => move_cp(cp.id, 'down')}
                                  >
                                    <AltArrowDown size={13} color="currentColor" />
                                  </Button>
                                </div>
                              </Table.Cell>

                              {/* - edit + delete - */}
                              <Table.Cell>
                                {can_manage_rewards && <div className="flex items-center justify-end gap-1.5">
                                  <Button
                                    size     ="sm"
                                    variant  ="primary"
                                    aria-label="Edit"
                                    onPress  ={() => { set_edit_cp(cp); edit_cp_state.open() }}
                                  >
                                    <PenNewSquare size={12} color="currentColor" />
                                    Edit
                                  </Button>
                                  <Button
                                    size     ="sm"
                                    variant  ="danger"
                                    aria-label="Delete"
                                    onPress  ={() => { set_del_cp(cp); del_cp_state.open() }}
                                  >
                                    <TrashBinTrash size={12} color="currentColor" />
                                    Delete
                                  </Button>
                                </div>}
                              </Table.Cell>

                            </Table.Row>
                          )
                        })}

                        {/* - final reward row — access target - */}
                        <Table.Row id="reward-final">
                          <Table.Cell>
                            <CheckCircle size={18} color="#10b981" className="opacity-80" />
                          </Table.Cell>
                          <Table.Cell>
                            <div className="py-3">
                              <p className="text-sm font-semibold text-foreground/85 whitespace-nowrap">{rw.name}</p>
                              <span className="text-[11px] text-foreground/30 font-mono whitespace-nowrap">{rw.uuid}</span>
                            </div>
                          </Table.Cell>
                          <Table.Cell>{''}</Table.Cell>
                          <Table.Cell>{''}</Table.Cell>
                          <Table.Cell>{''}</Table.Cell>
                          <Table.Cell>{''}</Table.Cell>
                        </Table.Row>

                      </Table.Body>
                    </Table.Content>
                  </Table.ScrollContainer>
                </Table>
              </Card.Content>

            </Card>
          )
        })}
      </div>

      {/* - create reward button - */}
      {can_manage_rewards && <div className="flex flex-col items-center gap-1.5 pt-2">
        <Button
          variant="primary"
          size   ="md"
          onPress={() => {
            set_create_rw_name('')
            set_create_rw_project_id(projects[0]?.uuid ?? null)
            create_rw_state.open()
          }}
        >
          <AddCircle size={15} color="currentColor" />
          Create Reward
        </Button>
      </div>}

      </>)}

      {/* - create reward modal - */}
      <AppModal
        state          ={create_rw_state}
        title          ="Create Reward"
        size           ="sm"
        footer={
          <>
            <Button slot="close" variant="secondary">Cancel</Button>
            <Button
              variant="primary"
              onPress={async () => {
                if (!user?.sub || !create_rw_name.trim() || !create_rw_project_id) return
                const res = await csrf_fetch(`/api/v3/rewards/${user.sub}`, {
                  method : 'POST',
                  headers: { 'content-type': 'application/json' },
                  body   : JSON.stringify({
                    project_id: create_rw_project_id,
                    name      : create_rw_name.trim(),
                  }),
                }).catch(() => null)
                if (!res || !res.ok) {
                  const __json = await res?.json().catch(() => null) as { error?: string } | null
                  toast.danger(__json?.error ?? 'Failed to create reward')
                  return
                }
                toast.success('Reward created')
                create_rw_state.close()
                await refetch()
              }}
            >
              Create
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4 [&_input:focus]:ring-0 [&_input:focus]:!border-foreground/[0.08]">

          <div className="flex flex-col gap-1.5">
            <label className="text-xs text-foreground/50">Reward Name</label>
            <Input
              variant    ="secondary"
              value      ={create_rw_name}
              onChange   ={e => set_create_rw_name(e.target.value)}
              placeholder="e.g. Access to Free"
            />
            <p className="text-[11px] text-foreground/25">This name shows up on every checkpoint page your visitors see.</p>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs text-foreground/50">Project</label>
            <Dropdown>
              <Button
                variant  ="secondary"
                className="w-full justify-between text-sm font-normal px-3 h-9 border border-foreground/[0.08]"
              >
                <span className="truncate text-foreground/60">
                  {create_rw_project_id
                    ? (projects.find(p => p.uuid === create_rw_project_id)?.name ?? 'Select project...')
                    : 'Select project...'}
                </span>
                <AltArrowDown size={13} className="shrink-0 opacity-40" />
              </Button>
              <Dropdown.Popover>
                <Dropdown.Menu
                  selectionMode    ="single"
                  selectedKeys     ={create_rw_project_id ? new Set([create_rw_project_id]) : new Set()}
                  onSelectionChange={keys => set_create_rw_project_id(Array.from(keys as Set<string>)[0] ?? null)}
                >
                  {projects.map(p => (
                    <Dropdown.Item key={p.uuid} id={p.uuid} textValue={p.name}><Label>{p.name}</Label></Dropdown.Item>
                  ))}
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
            <p className="text-[11px] text-foreground/25">Issued keys will be bound to this project.</p>
          </div>

        </div>
      </AppModal>

      {/* - create checkpoint modal — same shell + provider panels as edit. parent reward's    - */}
      {/* - start_token feeds the (post-create) callback URL note; postback_token feeds the      - */}
      {/* - Lootlabs postback URL. Short URL is required for ad providers (Demo stays optional).  - */}
      <CreateCheckpointModal
        state             ={create_cp_state}
        reward_id         ={create_cp_reward_id}
        reward_start_token={create_cp_reward_id ? (rewards.find(r => r.id === create_cp_reward_id)?.start_token ?? null) : null}
        postback_token    ={postback_token}
        owner_id          ={user?.sub}
        on_saved          ={refetch}
      />

      {/* - delete checkpoint modal - */}
      <AppModal
        state          ={del_cp_state}
        title          ="Delete Checkpoint?"
        size           ="xs"
        icon           ={<TrashBinTrash className="size-5" />}
        icon_class_name="bg-danger/10 text-danger"
        footer={
          <>
            <Button slot="close" variant="secondary">Cancel</Button>
            <Button
              slot   ="close"
              variant="danger"
              onPress={async () => {
                if (!user?.sub || !del_cp) return
                const res = await csrf_fetch(`/api/v3/rewards/${user.sub}/${del_cp.reward_id}/checkpoints/${del_cp.id}`, {
                  method: 'DELETE',
                }).catch(() => null)
                if (!res || !res.ok) {
                  toast.danger('Failed to delete checkpoint')
                  return
                }
                toast.success('Checkpoint deleted')
                await refetch()
              }}
            >
              Delete
            </Button>
          </>
        }
      >
        <p className="text-sm text-foreground/40 leading-relaxed">
          <span className="text-foreground/70 font-medium">"{del_cp?.checkpoint}"</span>{' '}
          will be permanently removed.
        </p>
      </AppModal>

      {/* - edit reward modal — tabbed HuiModal, manage_users_modal style - */}
      <EditRewardModal
        state    ={edit_rw_state}
        reward   ={edit_rw}
        projects ={projects}
        owner_id ={user?.sub}
        on_saved ={refetch}
      />

      {/* - edit checkpoint modal — single-form HuiModal in the same shell. parent reward's   - */}
      {/* - start_token (32-hex) is the first path segment of the opaque /ads/callback/X/Y    - */}
      {/* - URL the modal renders; postback_token is the per-owner Lootlabs postback URL slug. - */}
      <EditCheckpointModal
        state             ={edit_cp_state}
        checkpoint        ={edit_cp}
        reward_start_token={edit_cp ? (rewards.find(r => r.id === edit_cp.reward_id)?.start_token ?? null) : null}
        postback_token    ={postback_token}
        owner_id          ={user?.sub}
        on_saved          ={refetch}
      />

      {/* - legacy edit modal removed; surface now lives in elements/edit_reward_modal.tsx - */}

      {/* - delete reward modal - */}
      <AppModal
        state          ={del_rw_state}
        title          ="Delete Reward?"
        size           ="xs"
        icon           ={<TrashBinTrash className="size-5" />}
        icon_class_name="bg-danger/10 text-danger"
        footer={
          <>
            <Button slot="close" variant="secondary">Cancel</Button>
            <Button
              slot   ="close"
              variant="danger"
              onPress={async () => {
                if (!user?.sub || !del_rw) return
                await csrf_fetch(`/api/v3/rewards/${user.sub}/${del_rw.id}`, {
                  method: 'DELETE',
                }).catch(() => {})
                await refetch()
              }}
            >
              Delete
            </Button>
          </>
        }
      >
        <p className="text-sm text-foreground/40 leading-relaxed">
          <span className="text-foreground/70 font-medium">"{del_rw?.name}"</span>{' '}
          will be permanently removed.
        </p>
      </AppModal>

    </div>
  )
}
