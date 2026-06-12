'use client'

// - pemanis tab Nodes: peta dunia dotted 2D (SVG, NO WebGL) — reuse komponen yg sama dgn landing  - \\
// - page (marketing security section). arc great-circle antar region online (SG hub + US + EU)     - \\
// - mengikuti data live. dipilih ganti dari globe WebGL karena lebih ringan + selalu ke-render.    - \\

import { useMemo } from 'react'
import { WorldMap, type WorldMapDot } from '@/components/marketing/world_map'

// - subset region_view yg dibutuhin map (DRY: page yg nyusun, kita cuma baca). - \\
export interface region_input {
  name  : string
  online: boolean
}

interface region_geo {
  lat: number
  lng: number
}

// - koordinat region hardcoded — backend cuma punya kode sg/us/eu, gak ada lat/lng. cocokin sama    - \\
// - components/marketing/security_section.tsx __region biar konsisten antar surface.                 - \\
const __region_coords: Record<string, region_geo> = {
  Singapore: { lat: 1.29,  lng: 103.85 },
  'US East': { lat: 39.0,  lng: -77.0  },
  Europe   : { lat: 50.1,  lng: 8.7    },
}

const __line_color = '#3ddc97' // - emerald, samain sama landing page - \\

// - arc = tiap pasangan region online yg punya koordinat (full mesh, kaya landing). - \\
function build_dots(regions: region_input[]): WorldMapDot[] {

  const online = regions.filter(r => r.online && __region_coords[r.name])
  const dots: WorldMapDot[] = []

  for (let i = 0; i < online.length; i++) {
    for (let j = i + 1; j < online.length; j++) {
      const a = __region_coords[online[i].name]
      const b = __region_coords[online[j].name]
      if (a === b) continue // - dua region beda nama, koordinat sama → skip self-arc - \\
      dots.push({ start: a, end: b })
    }
  }

  return dots

}

interface system_globe_props {
  regions: region_input[]
}

/**
 * @description Peta dunia dotted 2D untuk tab Nodes — arc antar region online dari data live.
 * @param regions daftar region (origin + relay) yg sudah disusun page, sumber arc + status.
 * @returns peta SVG dengan arc beranimasi (selalu render basemap walau belum ada arc).
 */
export default function SystemGlobe({ regions }: system_globe_props) {

  // - online-set jadi key memo: dots cuma berubah saat region masuk/keluar online, bukan tiap tick. - \\
  const sig = regions
    .filter(r => r.online)
    .map(r => r.name)
    .sort()
    .join('|')

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const dots = useMemo(() => build_dots(regions), [sig])

  return (
    <div className="mx-auto w-full max-w-3xl">
      <WorldMap dots={dots} lineColor={__line_color} />
    </div>
  )

}
