'use client'

// - adapter: ubah daftar region live (origin/SG + relay us/eu) jadi arcs komunikasi buat globe. - \\
// - reuse komponen globe yg sama dgn marketing security section (DRY) — kita cuma nyuplai data. - \\
// - hub = node Singapore (origin); tiap relay online ditarik arc bolak-balik ke hub, intensitas - \\
// - (jumlah burst) ngikut RPS, warna ngikut status online. di-mount via dynamic import dari page. - \\

import { useMemo }          from 'react'
import { useReducedMotion } from 'motion/react'
import { World, type GlobePosition, type GlobeConfig } from '@/components/marketing/globe'

// - subset region_view yg dibutuhin globe (DRY: page yg nyusun, kita cuma baca). - \\
export interface region_input {
  name  : string
  online: boolean
  rps   : number
  conns : number
}

interface region_geo {
  lat: number
  lng: number
}

// - koordinat region hardcoded — data backend cuma punya kode sg/us/eu, gak ada lat/lng. - \\
const __region_coords: Record<string, region_geo> = {
  Singapore: { lat: 1.29,  lng: 103.85 },
  'US East': { lat: 39.0,  lng: -77.0  },
  Europe   : { lat: 50.1,  lng: 8.7    },
}

const __color_online  = '#34d399' // - emerald, samain sama dot status tabel - \\
const __color_offline = '#fb7185' // - rose - \\

// - berapa burst arc per relay berdasar RPS (lebih rame = lebih banyak). - \\
function burst_count(rps: number): number {

  if (rps >= 40) return 3
  if (rps >= 10) return 2
  return 1

}

function build_arcs(regions: region_input[]): GlobePosition[] {

  const located = regions.filter(r => __region_coords[r.name])
  if (located.length < 2) return []

  // - hub = Singapore kalau ada, else region pertama. - \\
  const hub     = located.find(r => r.name === 'Singapore') ?? located[0]
  const hub_geo = __region_coords[hub.name]

  const arcs: GlobePosition[] = []
  let order = 0

  for (const r of located) {
    if (r === hub) continue

    const geo = __region_coords[r.name]
    if (geo === hub_geo) continue // - region beda nama tapi koordinat sama hub → skip self-arc - \\

    const online = r.online && hub.online
    const color  = online ? __color_online : __color_offline
    const bursts = online ? burst_count(Math.max(r.rps, hub.rps)) : 1
    const alt    = 0.18 + Math.min(r.conns, 200) / 1000

    for (let b = 0; b < bursts; b++) {
      // - dua arah (hub→relay & relay→hub) biar kelihatan komunikasi bolak-balik. - \\
      arcs.push({ order: order++, startLat: hub_geo.lat, startLng: hub_geo.lng, endLat: geo.lat,     endLng: geo.lng,     arcAlt: alt, color })
      arcs.push({ order: order++, startLat: geo.lat,     startLng: geo.lng,     endLat: hub_geo.lat, endLng: hub_geo.lng, arcAlt: alt, color })
    }
  }

  return arcs

}

interface system_globe_props {
  regions: region_input[]
}

/**
 * @description Globe pemanis untuk tab Nodes — gambar arc komunikasi antar region dari data live.
 * @param regions daftar region (origin + relay) yg sudah disusun page, sumber arc + status.
 * @returns globe 3D berputar dengan arc realtime, atau placeholder kalau region < 2.
 */
export default function SystemGlobe({ regions }: system_globe_props) {

  const reduce_motion = useReducedMotion()

  // - signature visual: cuma berubah saat region set / status online berubah — BUKAN tiap tick metric - \\
  // - (~2s) atau RPS naik-turun. RPS sengaja gak masuk sig: kalau ikut, RPS yg goyang di sekitar      - \\
  // - threshold tier bakal remount WebGL terus (flicker). density burst tetap kepasang saat (re)mount. - \\
  const sig = regions
    .map(r => `${r.name}:${r.online ? 1 : 0}`)
    .join('|')

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const arcs = useMemo(() => build_arcs(regions), [sig])

  const config = useMemo<GlobeConfig>(() => ({
    autoRotate        : !reduce_motion,
    autoRotateSpeed   : 0.6,
    arcTime           : reduce_motion ? 4000 : 1600,
    arcLength         : 0.85,
    polygonColor      : 'rgba(255,255,255,0.32)',
    showAtmosphere    : true,
    atmosphereColor   : '#34d399',
    atmosphereAltitude: 0.12,
    globeColor        : '#0a1322',
    emissive          : '#06121f',
    emissiveIntensity : 0.12,
    ambientLight      : '#34d399',
    directionalLeftLight: '#ffffff',
    directionalTopLight : '#ffffff',
    pointLight        : '#34d399',
  }), [reduce_motion])

  // - Globe (di marketing/globe) build arc data SEKALI pas mount + bikin Scene/Camera tiap render.  - \\
  // - jadi: (1) key={sig} maksa remount bersih HANYA saat region/status berubah biar data baru ke-  - \\
  // - apply (tanpa key, React cuma re-render → Globe abai prop baru); (2) memo [sig] nahan remount   - \\
  // - tiap tick metric. di antara perubahan, arc flow + ring + rotasi jalan kontinu = kesan realtime. - \\
  const globe = useMemo(
    () => (arcs.length > 0 ? <World key={sig} globeConfig={config} data={arcs} /> : null),
    [sig, arcs, config],
  )

  if (!globe) {
    return (
      <div className="grid h-full place-items-center text-[13px] text-foreground/35">
        Not enough regions online to visualize.
      </div>
    )
  }

  return (
    <div aria-hidden className="absolute inset-0">
      {globe}
    </div>
  )

}
