'use client'

// - choropleth world map for the "Top Region" card on the rewards dashboard. runs on the same   - \\
// - chart stack as the overview page so both worlds render identically.                          - \\
// - data input: `reward_region_stat[]` with `region` as ISO 3166-1 alpha-2 country codes, matched - \\
// - straight onto the ISO_A2 property of data/globe.json (Natural Earth) — no numeric lookup.     - \\

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChoroplethChart,
         ChoroplethFeatureComponent,
         ChoroplethTooltip,
         ChoroplethZoomControls } from '@/components/charts/choropleth'
import type { ChoroplethFeature,
              ChoroplethFeatureProperties } from '@/components/charts/choropleth'
import type { FeatureCollection,
              Geometry }         from 'geojson'
import world_geo                 from '@/data/globe.json'
import { cn }                    from '@/lib/utils'
import { Button }                from '@hui-component/button'
import { Card }                  from '@hui-component/card'
import { Drawer,
         useOverlayState }       from '@hui-component/drawer'
import { Earth, MapPoint }       from '@solar-icons/react'
import type { reward_region_stat } from '@/models'

// !!! FLAG LIST !!! \\

interface __flag_entry { code: string; name: string; flag: string }

// - module-level cache so multiple <RegionMap> instances on the same dashboard share one fetch. - \\
// - the endpoint is immutable (changes only when ISO publishes a new code), so the in-memory     - \\
// - cache lives for the page's lifetime — no TTL needed.                                          - \\
let __flag_cache: __flag_entry[] | null = null
let __flag_inflight: Promise<__flag_entry[]> | null = null

async function __fetch_flags(): Promise<__flag_entry[]> {

  if (__flag_cache) return __flag_cache
  if (__flag_inflight) return __flag_inflight
  __flag_inflight = (async () => {
    try {
      const res = await fetch('/api/init_/country')
      const env = await res.json() as { success: boolean; data?: { flags: __flag_entry[] } }
      __flag_cache = env.success && env.data ? env.data.flags : []
      return __flag_cache
    } catch {
      __flag_cache = []
      return __flag_cache
    } finally {
      __flag_inflight = null
    }
  })()
  return __flag_inflight

}

// !!! COMPONENT !!! \\

export interface region_map_props {

  data: reward_region_stat[]

}

/**
 * @description interactive choropleth world map for visitor counts. swaps the previous Recharts
 *   horizontal bar by feeding the same `top_region` payload through a country-shape fill +
 *   tooltip. countries with zero traffic stay neutral so the heatmap reads cleanly.
 * @param {region_map_props} props
 * @returns {JSX.Element}
 */
export function RegionMap({ data }: region_map_props) {

  const region_max   = useMemo(() => Math.max(1, ...data.map(d => d.count)), [data])
  const region_total = useMemo(() => data.reduce((s, r) => s + r.count, 0),  [data])

  // - enrich the world GeoJSON with per-country counts, matched on ISO_A2 ("XX" = unknown is    - \\
  // - dropped). each feature carries `value` + `name` for the fill callback and the tooltip.     - \\
  const choropleth_fc = useMemo<FeatureCollection<Geometry, ChoroplethFeatureProperties>>(() => {

    const counts = new Map(data.filter(r => r.region && r.region !== 'XX').map(r => [r.region, r.count]))
    const fc     = world_geo as unknown as FeatureCollection<Geometry, Record<string, unknown>>
    return {
      type    : 'FeatureCollection',
      features: fc.features.map(f => {
        const props = (f.properties ?? {}) as Record<string, unknown>
        const iso   = props.ISO_A2 as string | undefined
        return {
          ...f,
          properties: {
            ...props,
            value: iso ? (counts.get(iso) ?? 0) : 0,
            name : (props.NAME ?? props.ADMIN ?? '') as string,
          },
        }
      }),
    }

  }, [data])

  // - sequential blue ramp keyed on count; countries with no visitors stay a faint outline. - \\
  const region_color = useCallback((feature: ChoroplethFeature) => {

    const v = Number((feature.properties as { value?: number })?.value ?? 0)
    if (v <= 0) return 'color-mix(in oklab, var(--foreground) 7%, transparent)'
    const t = Math.min(1, v / region_max)
    return `color-mix(in oklab, #3b82f6 ${Math.round(28 + t * 72)}%, transparent)`

  }, [region_max])

  // - feature title: country name + its share of all visitors (e.g. "Indonesia (28.1%)"). - \\
  const region_label = useCallback((feature: ChoroplethFeature) => {

    const name = String((feature.properties as { name?: string })?.name || 'Unknown')
    const val  = Number((feature.properties as { value?: number })?.value ?? 0)
    const pct  = region_total > 0 ? (val / region_total) * 100 : 0
    return `${name} (${pct.toFixed(1)}%)`

  }, [region_total])

  const drawer_state = useOverlayState()

  // - responsive drawer placement: desktop slides in from the right (side-sheet), mobile slides up - \\
  // - from the bottom (bottom-sheet). matchMedia keeps it cheap — listener fires only on breakpoint - \\
  // - crossings, not on every render. defaults to 'right' so SSR + first paint match desktop layout.  - \\
  const [drawer_placement, set_drawer_placement] = useState<'right' | 'bottom'>('right')
  useEffect(() => {
    const __mq     = window.matchMedia('(max-width: 640px)')
    const __update = () => set_drawer_placement(__mq.matches ? 'bottom' : 'right')
    __update()
    __mq.addEventListener('change', __update)
    return () => __mq.removeEventListener('change', __update)
  }, [])

  // - flag list fetched from GET /api/init_/country on mount. seeds from the module-level cache  - \\
  // - first so a second mount on the same page is instant. covers all ~245 ISO 3166-1 alpha-2    - \\
  // - codes via regional-indicator code points server-side — no client-side flag table needed.   - \\
  const [flags, set_flags] = useState<readonly __flag_entry[]>(() => __flag_cache ?? [])

  useEffect(() => {

    let cancelled = false
    if (__flag_cache && __flag_cache.length > 0) return
    __fetch_flags().then(list => {
      if (!cancelled) set_flags(list)
    })
    return () => { cancelled = true }

  }, [])

  // - flag lookup map for O(1) hover-time access. rebuilt only when the fetched list changes. - \\
  const flag_index = useMemo(() => {

    const m = new Map<string, __flag_entry>()
    for (const f of flags) m.set(f.code, f)
    return m

  }, [flags])

  const find_opt = (alpha2: string | null) =>
    alpha2 ? flag_index.get(alpha2) : undefined

  // - precomputed sort-desc of countries WITH visitors. zero-count entries are filtered out so   - \\
  // - they never leak into the drawer list (or — previously — the top-1 fallback label).         - \\
  const sorted_data = useMemo(
    () => data.filter(r => r.count > 0).sort((a, b) => b.count - a.count),
    [data],
  )

  return (
    <>

      {/* - title row sits inside Card.Header so its padding matches every other Card.Header on   - */}
      {/* - the dashboard (e.g. Tab Type next to it) — both titles align vertically.                - */}
      {/* - hover detail lives in the chart's own tooltip (same as the overview map), so the header - */}
      {/* - stays a plain Earth icon + "Top Region" + subtitle.                                      - */}
      <Card.Header>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Earth size={15} color="currentColor" className="text-foreground/40" />
            <Card.Title style={{ letterSpacing: '-0.3px' }}>Top Region</Card.Title>
          </div>
          <Card.Description className="mt-0.5">Visitors by country / region</Card.Description>
        </div>
      </Card.Header>

      <Card.Content>

        {/* - same choropleth stack, palette and framing as the overview map. an empty dataset      - */}
        {/* - degrades to the same icon + explanation used by the chart panels, not an all-grey world. - */}
        {region_total === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 h-[280px] px-6 text-center">
            <div className="flex items-center justify-center size-9 rounded-lg border border-foreground/[0.08] text-foreground/30">
              <MapPoint size={16} color="currentColor" />
            </div>
            <p className="text-[12px] text-foreground/45 leading-tight">No regions yet</p>
            <p className="text-[11px] text-foreground/25 leading-snug max-w-[230px]">
              Countries light up here as visitors open your reward link.
            </p>
          </div>
        ) : (
          <ChoroplethChart
            data             ={choropleth_fc}
            animationDuration={0}
            aspectRatio      ="auto"
            center           ={[12, 28]}
            className        ="h-[280px]"
            zoomEnabled
            zoomMin          ={1}
            zoomMax          ={8}
          >
            <ChoroplethFeatureComponent
              getFeatureColor={region_color}
              stroke         ="var(--background)"
              strokeWidth    ={0.4}
            />
            <ChoroplethTooltip
              getFeatureName ={region_label}
              getFeatureValue={f => Number((f.properties as { value?: number })?.value ?? 0)}
              valueLabel     ="Visitors"
            />
            <ChoroplethZoomControls />
          </ChoroplethChart>
        )}

        {/* - bottom bar matches the screenshot · "Geographies" stays visually active (the map is - */}
        {/* - the only section). "Views" is a clickable tab-styled button that opens the drawer    - */}
        {/* - instead of switching the visible section.                                              - */}
        <div className="mt-2 flex items-center justify-center">
          <div className="flex items-center gap-6 relative">

            <div className="relative text-[13px] py-2 flex items-center gap-1.5 text-foreground/90 font-medium">
              Geographies
              <span className="absolute -bottom-px left-0 right-0 h-[1.5px] bg-accent rounded-full" />
            </div>

            <button
              type     ="button"
              onClick  ={drawer_state.open}
              className={cn(
                'relative text-[13px] py-2 flex items-center gap-1.5 transition-colors',
                'text-foreground/35 hover:text-foreground/70 font-normal',
              )}
            >
              <MapPoint size={11} color="currentColor" weight="Bold" />
              Views
            </button>

          </div>
        </div>

      </Card.Content>

      {/* - drawer · opens on Views. floating panel on the right, sorted-desc country list.        - */}
      {/* - detached from all four edges via my-4 mr-4 + explicit height (so the bottom margin     - */}
      {/* - actually pushes — Dialog stretches to h-full otherwise). dropped the heavy backdrop      - */}
      {/* - blur (2xl on panel + sm on backdrop) that was causing FPS drop on open; the dashboard   - */}
      {/* - is dark enough that opaque-ish fill reads the same without the GPU cost.                  - */}
      <Drawer state={drawer_state}>
        <Drawer.Backdrop>
          <Drawer.Content placement={drawer_placement}>
            <Drawer.Dialog
              className={cn(
                'flex flex-col',
                // - placement-specific floating + sizing. desktop = side-sheet detached on top/right/   - \\
                // - bottom; mobile = bottom-sheet detached on left/right/bottom with capped height so   - \\
                // - the map underneath is still partially visible.                                       - \\
                drawer_placement === 'right'
                  ? 'sm:!max-w-[640px] !my-4 !mr-4 !h-[calc(100dvh-2rem)]'    // - wider so HeroUI Table's default chrome fits with breathing room - \\
                  : '!mx-4 !mb-4 !max-h-[85dvh]',
                '!rounded-3xl !overflow-hidden',                          // - all-corner radius                  - \\
                '!border !border-foreground/[0.08]',                       // - hairline edge for depth            - \\
                '!bg-surface',                                            // - same fill as Card, no backdrop blur - \\
                '!shadow-[0_25px_60px_-15px_rgba(0,0,0,0.7)]',            // - soft drop shadow                   - \\
              )}
            >
              {drawer_placement === 'bottom' && <Drawer.Handle />}
              <Drawer.CloseTrigger />
              <Drawer.Header>
                <Drawer.Heading>
                  <div className="flex items-center gap-2">
                    <Earth size={15} color="currentColor" weight="Bold" className="text-foreground/55" />
                    <span>All region</span>
                  </div>
                </Drawer.Heading>
                <p className="mt-1 text-[12px] text-foreground/40">
                  {sorted_data.length} {sorted_data.length === 1 ? 'country' : 'countries'} on the map, {region_total.toLocaleString()} {region_total === 1 ? 'visitor' : 'visitors'} so far
                </p>
              </Drawer.Header>
              <Drawer.Body className="!px-5">
                {/* - layout per the v2 reference: a rounded grey "section bar" carries the column         - */}
                {/* - labels, data rows below sit on the same 3-column grid template so values stack       - */}
                {/* - directly under their labels. `grid-cols-3` gives three equal fractions for the         - */}
                {/* - evenly-spaced look. bar renders even when the list is empty — keeps the surface       - */}
                {/* - readable as a table at rest.                                                            - */}
                {/* - bar + rows get `-mx-3` so their outer-left lands on the same x as the header title +   - */}
                {/* - subtitle (which sit at Drawer.Header's default padding, slightly less than Body's). the - */}
                {/* - bar effectively extends leftward to "align with the desc" per the design ask.            - */}
                <div className="flex flex-col gap-1 -mx-3">
                  <div className="grid grid-cols-3 gap-3 items-center rounded-xl bg-foreground/[0.04] px-4 py-2.5 mb-2 text-[13px] text-foreground/80">
                    <div className="truncate">Country</div>
                    <div>Total Visitor</div>
                    <div>Percentage</div>
                  </div>
                  {sorted_data.length === 0 ? (
                    <div className="flex items-center justify-center py-16 text-[12px] text-foreground/35">
                      No visitor data yet
                    </div>
                  ) : (
                    sorted_data.map(row => {
                      const opt = find_opt(row.region)
                      const pct = region_total > 0 ? (row.count / region_total) * 100 : 0
                      return (
                        <div
                          key      ={row.region}
                          className="grid grid-cols-3 gap-3 items-center px-4 py-2 rounded-lg hover:bg-foreground/[0.03] text-[13px] transition-colors duration-150"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-base leading-none shrink-0 w-5">{opt?.flag ?? ''}</span>
                            <span className="text-foreground/85 truncate">{opt?.name ?? row.region}</span>
                          </div>
                          <div className="text-foreground font-medium">
                            {row.count.toLocaleString()}
                          </div>
                          <div className="text-foreground/40">
                            {pct.toFixed(1)}%
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              </Drawer.Body>
              <Drawer.Footer>
                <Button slot="close" variant="secondary">Close</Button>
              </Drawer.Footer>
            </Drawer.Dialog>
          </Drawer.Content>
        </Drawer.Backdrop>
      </Drawer>

    </>
  )

}
