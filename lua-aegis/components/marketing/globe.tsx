'use client'

import { useEffect, useRef, useState }                 from 'react'
import { Color, Scene, Fog, PerspectiveCamera, Vector3 } from 'three'
import ThreeGlobe                                        from 'three-globe'
import { Canvas, extend, useThree, type ThreeElement }   from '@react-three/fiber'
import { OrbitControls }                                 from '@react-three/drei'
import countries                                         from '@/data/globe.json'

// - WebGL globe for the marketing security section. adapted from the github-globe component:        - \\
// -   - hex-polygon landmasses (from data/globe.json — natural-earth 110m country set)                - \\
// -   - animated dashed arcs hopping between region anchors                                            - \\
// -   - pulsing rings on a random subset of points each tick                                            - \\
// - r3f v9 / react 19 note: the JSX element is registered via extend({ ThreeGlobe }) and typed with    - \\
// -  ThreeElement (v8's Object3DNode was removed). this whole tree only ever runs client-side — the     - \\
// -  section dynamic-imports it with ssr:false because three touches window.                            - \\

extend({ ThreeGlobe })

declare module '@react-three/fiber' {
  interface ThreeElements {
    threeGlobe: ThreeElement<typeof ThreeGlobe>
  }
}

const __ring_propagation_speed = 3
const __aspect                 = 1.2
const __camera_z               = 300

export type GlobePosition = {
  order   : number
  startLat: number
  startLng: number
  endLat  : number
  endLng  : number
  arcAlt  : number
  color   : string
}

export type GlobeConfig = {
  pointSize?           : number
  globeColor?          : string
  showAtmosphere?      : boolean
  atmosphereColor?     : string
  atmosphereAltitude?  : number
  emissive?            : string
  emissiveIntensity?   : number
  shininess?           : number
  polygonColor?        : string
  ambientLight?        : string
  directionalLeftLight?: string
  directionalTopLight? : string
  pointLight?          : string
  arcTime?             : number
  arcLength?           : number
  rings?               : number
  maxRings?            : number
  initialPosition?     : { lat: number; lng: number }
  autoRotate?          : boolean
  autoRotateSpeed?     : number
}

interface WorldProps {
  globeConfig: GlobeConfig
  data       : GlobePosition[]
}

type GlobePoint = {
  size : number
  order: number
  color: (t: number) => string
  lat  : number
  lng  : number
}

let __numbers_of_rings: number[] = [0]

/**
 * @description the inner three-globe object — builds hex landmasses, arcs, points and rings from the
 * supplied arc data and config. mounts inside the <World /> canvas.
 * @param {WorldProps} props globe config + arc data
 * @returns {JSX.Element}
 */
export function Globe({ globeConfig, data }: WorldProps) {

  const [globe_data, set_globe_data] = useState<GlobePoint[] | null>(null)

  const globe_ref = useRef<ThreeGlobe | null>(null)

  const default_props = {
    pointSize         : 1,
    atmosphereColor   : '#ffffff',
    showAtmosphere    : true,
    atmosphereAltitude: 0.1,
    polygonColor      : 'rgba(255,255,255,0.7)',
    globeColor        : '#1d072e',
    emissive          : '#000000',
    emissiveIntensity : 0.1,
    shininess         : 0.9,
    arcTime           : 2000,
    arcLength         : 0.9,
    rings             : 1,
    maxRings          : 3,
    ...globeConfig,
  }

  useEffect(() => {

    if (globe_ref.current) {
      build_data()
      build_material()
    }

  }, [globe_ref.current])

  const build_material = () => {

    if (!globe_ref.current) return

    const globe_material = globe_ref.current.globeMaterial() as unknown as {
      color            : Color
      emissive         : Color
      emissiveIntensity: number
      shininess        : number
    }

    globe_material.color             = new Color(default_props.globeColor)
    globe_material.emissive          = new Color(default_props.emissive)
    globe_material.emissiveIntensity = default_props.emissiveIntensity
    globe_material.shininess         = default_props.shininess

  }

  const build_data = () => {

    const arcs   = data
    const points : GlobePoint[] = []

    for (let i = 0; i < arcs.length; i++) {

      const arc = arcs[i]
      const rgb = hex_to_rgb(arc.color) as { r: number; g: number; b: number }

      points.push({
        size : default_props.pointSize,
        order: arc.order,
        color: (t: number) => `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${1 - t})`,
        lat  : arc.startLat,
        lng  : arc.startLng,
      })
      points.push({
        size : default_props.pointSize,
        order: arc.order,
        color: (t: number) => `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${1 - t})`,
        lat  : arc.endLat,
        lng  : arc.endLng,
      })

    }

    // - drop duplicate anchors that share the same lat/lng so rings don't stack. - \\
    const filtered_points = points.filter(
      (v, i, a) =>
        a.findIndex(v2 =>
          ['lat', 'lng'].every(k => v2[k as 'lat' | 'lng'] === v[k as 'lat' | 'lng']),
        ) === i,
    )

    set_globe_data(filtered_points)

  }

  useEffect(() => {

    if (globe_ref.current && globe_data) {
      globe_ref.current
        .hexPolygonsData(countries.features)
        .hexPolygonResolution(3)
        .hexPolygonMargin(0.7)
        .showAtmosphere(default_props.showAtmosphere)
        .atmosphereColor(default_props.atmosphereColor)
        .atmosphereAltitude(default_props.atmosphereAltitude)
        .hexPolygonColor(() => default_props.polygonColor)

      start_animation()
    }

  }, [globe_data])

  const start_animation = () => {

    if (!globe_ref.current || !globe_data) return

    // - three-globe's accessor callbacks are loosely typed (overloaded value-or-fn signatures), so   - \\
    // -  the param is annotated `any` here — same as the upstream component — and narrowed inline.     - \\
    globe_ref.current
      .arcsData(data)
      .arcStartLat((d: any) => (d as GlobePosition).startLat * 1)
      .arcStartLng((d: any) => (d as GlobePosition).startLng * 1)
      .arcEndLat((d: any) => (d as GlobePosition).endLat * 1)
      .arcEndLng((d: any) => (d as GlobePosition).endLng * 1)
      .arcColor((d: any) => (d as GlobePosition).color)
      .arcAltitude((d: any) => (d as GlobePosition).arcAlt * 1)
      .arcStroke(() => [0.32, 0.28, 0.3][Math.round(Math.random() * 2)])
      .arcDashLength(default_props.arcLength)
      .arcDashInitialGap((d: any) => (d as GlobePosition).order * 1)
      .arcDashGap(15)
      .arcDashAnimateTime(() => default_props.arcTime)

    globe_ref.current
      .pointsData(data)
      .pointColor((d: any) => (d as GlobePosition).color)
      .pointsMerge(true)
      .pointAltitude(0.0)
      .pointRadius(2)

    globe_ref.current
      .ringsData([])
      .ringColor((d: any) => (t: number) => (d as GlobePoint).color(t))
      .ringMaxRadius(default_props.maxRings)
      .ringPropagationSpeed(__ring_propagation_speed)
      .ringRepeatPeriod((default_props.arcTime * default_props.arcLength) / default_props.rings)

  }

  useEffect(() => {

    if (!globe_ref.current || !globe_data) return

    const interval = setInterval(() => {

      if (!globe_ref.current || !globe_data) return

      __numbers_of_rings = gen_random_numbers(0, data.length, Math.floor((data.length * 4) / 5))

      globe_ref.current.ringsData(globe_data.filter((_, i) => __numbers_of_rings.includes(i)))

    }, 2000)

    return () => clearInterval(interval)

  }, [globe_ref.current, globe_data])

  return <threeGlobe ref={globe_ref} />

}

/**
 * @description syncs the WebGL renderer to the device pixel ratio + canvas size, with a transparent
 * clear color so the globe sits on the page background.
 * @returns {null}
 */
function WebGLRendererConfig() {

  const { gl, size } = useThree()

  useEffect(() => {

    gl.setPixelRatio(window.devicePixelRatio)
    gl.setSize(size.width, size.height)
    gl.setClearColor(0xffaaff, 0)

  }, [])

  return null

}

/**
 * @description full canvas wrapper — sets up the scene, lights, the auto-rotating globe and locked
 * orbit controls. this is the export the section mounts (dynamically, client-only).
 * @param {WorldProps} props globe config + arc data
 * @returns {JSX.Element}
 */
export function World(props: WorldProps) {

  const { globeConfig } = props

  const scene = new Scene()
  scene.fog   = new Fog(0xffffff, 400, 2000)

  return (
    <Canvas scene={scene} camera={new PerspectiveCamera(50, __aspect, 180, 1800)}>
      <WebGLRendererConfig />
      <ambientLight color={globeConfig.ambientLight} intensity={0.6} />
      <directionalLight color={globeConfig.directionalLeftLight} position={new Vector3(-400, 100, 400)} />
      <directionalLight color={globeConfig.directionalTopLight}  position={new Vector3(-200, 500, 200)} />
      <pointLight color={globeConfig.pointLight} position={new Vector3(-200, 500, 200)} intensity={0.8} />
      <Globe {...props} />
      <OrbitControls
        enablePan       ={false}
        enableZoom      ={false}
        minDistance     ={__camera_z}
        maxDistance     ={__camera_z}
        autoRotate      ={globeConfig.autoRotate ?? true}
        autoRotateSpeed ={globeConfig.autoRotateSpeed ?? 1}
        minPolarAngle   ={Math.PI / 3.5}
        maxPolarAngle   ={Math.PI - Math.PI / 3}
      />
    </Canvas>
  )

}

/**
 * @description parses a hex color (#rgb or #rrggbb) into its r/g/b channels.
 * @param {string} hex source hex string
 * @returns {{ r: number, g: number, b: number } | null}
 */
export function hex_to_rgb(hex: string) {

  const shorthand_regex = /^#?([a-f\d])([a-f\d])([a-f\d])$/i
  hex = hex.replace(shorthand_regex, (_, r, g, b) => r + r + g + g + b + b)

  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)

  return result
    ? {
        r: parseInt(result[1], 16),
        g: parseInt(result[2], 16),
        b: parseInt(result[3], 16),
      }
    : null

}

/**
 * @description returns `count` unique random integers in the [min, max) range — used to pick which
 * point anchors pulse a ring on each tick.
 * @param {number} min inclusive lower bound
 * @param {number} max exclusive upper bound
 * @param {number} count how many unique values to return
 * @returns {number[]}
 */
export function gen_random_numbers(min: number, max: number, count: number) {

  const arr: number[] = []

  while (arr.length < count) {
    const r = Math.floor(Math.random() * (max - min)) + min
    if (arr.indexOf(r) === -1) arr.push(r)
  }

  return arr

}
