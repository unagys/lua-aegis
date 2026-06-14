'use client'

// - choropleth world map for the "Top Region" card on the rewards dashboard.                    - \\
// - data input: `reward_region_stat[]` with `region` as ISO 3166-1 alpha-2 country codes        - \\
// - (e.g. "US", "ID"). the bundled world-110m TopoJSON identifies countries by their ISO        - \\
// - 3166-1 numeric code (e.g. "840" for US), so we translate alpha-2 → numeric via the           - \\
// - lookup table below. countries without visitor data render as a neutral gray fill;             - \\
// - countries with traffic interpolate between dark violet and brand violet on a log scale.       - \\

import { useEffect, useMemo, useState } from 'react'
import {
  ComposableMap,
  Geographies,
  Geography,
}                                from 'react-simple-maps'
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

// !!! ISO 3166-1 ALPHA-2 → NUMERIC !!! \\
// - covers every officially-assigned country code so any visitor IP geo lookup that returns      - \\
// - an alpha-2 finds its numeric counterpart on the map. unknown / private codes (e.g. "T1"     - \\
// - for Tor exits, "ZZ" unknown) fall through to neutral.                                         - \\

const __alpha2_to_numeric: Record<string, string> = {
  AF: '004', AL: '008', AQ: '010', DZ: '012', AS: '016', AD: '020', AO: '024', AG: '028',
  AZ: '031', AR: '032', AU: '036', AT: '040', BS: '044', BH: '048', BD: '050', AM: '051',
  BB: '052', BE: '056', BM: '060', BT: '064', BO: '068', BA: '070', BW: '072', BV: '074',
  BR: '076', BZ: '084', IO: '086', SB: '090', VG: '092', BN: '096', BG: '100', MM: '104',
  BI: '108', BY: '112', KH: '116', CM: '120', CA: '124', CV: '132', KY: '136', CF: '140',
  LK: '144', TD: '148', CL: '152', CN: '156', TW: '158', CX: '162', CC: '166', CO: '170',
  KM: '174', YT: '175', CG: '178', CD: '180', CK: '184', CR: '188', HR: '191', CU: '192',
  CY: '196', CZ: '203', BJ: '204', DK: '208', DM: '212', DO: '214', EC: '218', SV: '222',
  GQ: '226', ET: '231', ER: '232', EE: '233', FO: '234', FK: '238', GS: '239', FJ: '242',
  FI: '246', AX: '248', FR: '250', GF: '254', PF: '258', TF: '260', DJ: '262', GA: '266',
  GE: '268', GM: '270', PS: '275', DE: '276', GH: '288', GI: '292', KI: '296', GR: '300',
  GL: '304', GD: '308', GP: '312', GU: '316', GT: '320', GN: '324', GY: '328', HT: '332',
  HM: '334', VA: '336', HN: '340', HK: '344', HU: '348', IS: '352', IN: '356', ID: '360',
  IR: '364', IQ: '368', IE: '372', IM: '833', IL: '376', IT: '380', CI: '384', JM: '388',
  JP: '392', KZ: '398', JO: '400', KE: '404', KP: '408', KR: '410', KW: '414', KG: '417',
  LA: '418', LB: '422', LS: '426', LV: '428', LR: '430', LY: '434', LI: '438', LT: '440',
  LU: '442', MO: '446', MG: '450', MW: '454', MY: '458', MV: '462', ML: '466', MT: '470',
  MQ: '474', MR: '478', MU: '480', MX: '484', MC: '492', MN: '496', MD: '498', ME: '499',
  MS: '500', MA: '504', MZ: '508', OM: '512', NA: '516', NR: '520', NP: '524', NL: '528',
  CW: '531', AW: '533', SX: '534', BQ: '535', NC: '540', VU: '548', NZ: '554', NI: '558',
  NE: '562', NG: '566', NU: '570', NF: '574', NO: '578', MP: '580', UM: '581', FM: '583',
  MH: '584', PW: '585', PK: '586', PA: '591', PG: '598', PY: '600', PE: '604', PH: '608',
  PN: '612', PL: '616', PT: '620', GW: '624', TL: '626', PR: '630', QA: '634', RE: '638',
  RO: '642', RU: '643', RW: '646', BL: '652', SH: '654', KN: '659', AI: '660', LC: '662',
  MF: '663', PM: '666', VC: '670', SM: '674', ST: '678', SA: '682', SN: '686', RS: '688',
  SC: '690', SL: '694', SG: '702', SK: '703', VN: '704', SI: '705', SO: '706', ZA: '710',
  ZW: '716', ES: '724', SS: '728', SD: '729', EH: '732', SR: '740', SJ: '744', SZ: '748',
  SE: '752', CH: '756', SY: '760', TJ: '762', TH: '764', TG: '768', TK: '772', TO: '776',
  TT: '780', AE: '784', TN: '788', TR: '792', TM: '795', TC: '796', TV: '798', UG: '800',
  UA: '804', MK: '807', EG: '818', GB: '826', GG: '831', JE: '832', US: '840', BF: '854',
  UY: '858', UZ: '860', VE: '862', WF: '876', WS: '882', YE: '887', ZM: '894',
}

// - inverse lookup so the hover tooltip can map back from a Geography's numeric id to the   - \\
// - alpha-2 we need to find a flag in __country_options. built once at module load.          - \\
const __numeric_to_alpha2: Record<string, string> = Object.fromEntries(
  Object.entries(__alpha2_to_numeric).map(([a2, num]) => [num, a2]),
)

// !!! COLOR SCALE !!! \\
// - linear interpolation #2a1851 (dark violet base) → #8b5cf6 (brand violet) keyed on the       - \\
// - log-scaled ratio of count / max_count. log scale because reward traffic distributes        - \\
// - heavy-tailed (top country often has 100× the long-tail).                                    - \\

const __scale_from = [42, 24, 81]       // - #2a1851 - \\
const __scale_to   = [139, 92, 246]     // - #8b5cf6 - \\
const __scale_zero = 'color-mix(in oklab, var(--foreground) 6%, transparent)'   // - no-data dots: foreground-tinted so they show on light + dark - \\

function __color_for(count: number, max: number): string {

  if (count <= 0 || max <= 0) return __scale_zero
  const t = Math.log(count + 1) / Math.log(max + 1)
  const r = Math.round(__scale_from[0] + (__scale_to[0] - __scale_from[0]) * t)
  const g = Math.round(__scale_from[1] + (__scale_to[1] - __scale_from[1]) * t)
  const b = Math.round(__scale_from[2] + (__scale_to[2] - __scale_from[2]) * t)
  return `rgb(${r}, ${g}, ${b})`

}

// !!! COMPONENT !!! \\

export interface region_map_props {

  data: reward_region_stat[]

}

interface __hover_state {

  alpha2: string | null
  name  : string
  count : number
  x     : number
  y     : number

}

/**
 * @description interactive choropleth world map for visitor counts. swaps the previous Recharts
 *   horizontal bar by feeding the same `top_region` payload through a country-shape fill +
 *   tooltip. countries with zero traffic stay neutral so the heatmap reads cleanly.
 * @param {region_map_props} props
 * @returns {JSX.Element}
 */
// !!! INTENSITY BUCKETS for the SVG <pattern> fills !!! \\
// - 6 discrete levels so the dot pattern uses one of N pre-defined fills rather than a unique  - \\
// - pattern per country. each level has its own <pattern> defined inside the SVG <defs>.       - \\
// - level 0 = neutral (no data). 1..5 = increasing violet intensity from log-scaled count.     - \\

const __LEVEL_FILLS = [
  'color-mix(in oklab, var(--foreground) 10%, transparent)',   // - level 0 · no data, foreground-tinted dots (light + dark) - \\
  '#3a2566',                       // - level 1 · darkest violet         - \\
  '#553a8d',                       // - level 2                            - \\
  '#6f4ec0',                       // - level 3                            - \\
  '#8b5cf6',                       // - level 4 · brand violet            - \\
  '#a78bfa',                       // - level 5 · brightest violet         - \\
]

function __level_for(count: number, max: number): number {

  if (count <= 0 || max <= 0) return 0
  const t = Math.log(count + 1) / Math.log(max + 1)
  // - clamp into 1..5 (level 0 is reserved for zero count). - \\
  return Math.max(1, Math.min(5, Math.ceil(t * 5)))

}

export function RegionMap({ data }: region_map_props) {

  // - precompute count-by-numeric so each Geography render is O(1) lookup, not O(N) scan. - \\
  const counts_by_numeric = useMemo(() => {

    const m = new Map<string, number>()
    for (const row of data) {
      const num = __alpha2_to_numeric[row.region]
      if (num) m.set(num, row.count)
    }
    return m

  }, [data])

  const max_count    = useMemo(() => Math.max(0, ...data.map(d => d.count)), [data])
  const region_total = useMemo(() => data.reduce((s, r) => s + r.count, 0),  [data])

  const [hovered, set_hovered] = useState<__hover_state | null>(null)
  const drawer_state           = useOverlayState()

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

  // - top-left label · ONLY appears while the user is actively hovering a country. no fallback   - \\
  // - to "top-1 country" — the card header already says "Top Region / Visitors by country /     - \\
  // - region", so showing a misleading 0% label for the default state was clutter.                - \\
  const label = useMemo(() => {

    if (!hovered) return null
    const pct = region_total > 0 ? (hovered.count / region_total) * 100 : 0
    return { name: hovered.name, alpha2: hovered.alpha2, pct, count: hovered.count }

  }, [hovered, region_total])

  return (
    <>

      {/* - title row sits inside Card.Header so its padding matches every other Card.Header on   - */}
      {/* - the dashboard (e.g. Tab Type next to it) — both titles align vertically.                - */}
      {/* - default content: Earth icon + "Top Region" + subtitle. on hover: flag + country name + - */}
      {/* - count / percentage. gradient legend sits on the right of the same row.                  - */}
      <Card.Header>
        <div className="flex items-start justify-between gap-3 w-full">
          {label ? (
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-base leading-none">{find_opt(label.alpha2)?.flag ?? '📍'}</span>
                <Card.Title style={{ letterSpacing: '-0.3px' }}>
                  <span key={label.name} className="t-text-swap-in">{label.name}</span>
                </Card.Title>
              </div>
              <Card.Description className="mt-0.5">
                {label.count > 0
                  ? `${label.count.toLocaleString()} visitors · ${label.pct.toFixed(1)}%`
                  : 'No visitors yet'}
              </Card.Description>
            </div>
          ) : (
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Earth size={15} color="currentColor" className="text-foreground/40" />
                <Card.Title style={{ letterSpacing: '-0.3px' }}>
                  <span key="top-region" className="t-text-swap-in">Top Region</span>
                </Card.Title>
              </div>
              <Card.Description className="mt-0.5">Visitors by country / region</Card.Description>
            </div>
          )}

          {/* - gradient legend: Low ▒▒▒ High. stays in place regardless of hover. - */}
          <div className="flex items-center gap-2 text-[11px] text-foreground/40 mt-1 shrink-0">
            <span>Low</span>
            <div
              className="h-1.5 w-24 rounded-full"
              style={{
                background: `linear-gradient(to right, ${__LEVEL_FILLS[1]} 0%, ${__LEVEL_FILLS[3]} 50%, ${__LEVEL_FILLS[5]} 100%)`,
              }}
            />
            <span>High</span>
          </div>
        </div>
      </Card.Header>

      <Card.Content>

        {/* - the stippled world map. explicit width/height props on ComposableMap set a 16:7    - */}
        {/* - viewBox so the SVG keeps a wide, short footprint and doesn't dominate vertically.   - */}
        {/* - patterns use userSpaceOnUse so the dots align to one global grid → no visible      - */}
        {/* - country borders, the map reads as a continuous dot-grid.                            - */}
        <div style={{ maxHeight: 280, overflow: 'hidden' }}>
          <ComposableMap
            width  ={900}
            height ={400}
            projection      ="geoMercator"
            projectionConfig={{ scale: 145, center: [10, 30] }}
            style           ={{ width: '100%', height: 'auto', display: 'block' }}
          >
            <defs>
              {__LEVEL_FILLS.map((color, i) => (
                <pattern
                  key          ={i}
                  id           ={`dots-l${i}`}
                  patternUnits ="userSpaceOnUse"
                  width        ={4}
                  height       ={4}
                >
                  <circle cx={2} cy={2} r={0.7} fill={color} />
                </pattern>
              ))}
            </defs>

            <Geographies geography="/assets/maps/world-110m.json">
              {({ geographies }) => geographies.map(geo => {

                const numeric  = String(geo.id)
                const count    = counts_by_numeric.get(numeric) ?? 0
                const level    = __level_for(count, max_count)
                const has_data = count > 0

                return (
                  <Geography
                    key       ={geo.rsmKey}
                    geography ={geo}
                    fill      ={`url(#dots-l${level})`}
                    stroke    ="none"
                    onMouseEnter={() => {
                      set_hovered({
                        alpha2: __numeric_to_alpha2[numeric] ?? null,
                        name  : (geo.properties as { name?: string }).name ?? numeric,
                        count,
                        x     : 0,
                        y     : 0,
                      })
                    }}
                    onMouseLeave={() => set_hovered(null)}
                    style={{
                      default: { outline: 'none', transition: 'opacity 150ms ease' },
                      hover  : { outline: 'none', opacity: has_data ? 1 : 0.85, cursor: 'pointer' },
                      pressed: { outline: 'none' },
                    }}
                  />
                )

              })}
            </Geographies>
          </ComposableMap>
        </div>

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
                '!bg-background/95',                                      // - near-opaque fill, no backdrop blur - \\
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
