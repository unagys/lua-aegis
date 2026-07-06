'use client'

// - shared <DocsImage> for any framed image inside the docs surface. wraps next/image with a HeroUI - \\
// - Skeleton overlay sized to the same aspect ratio so the layout never shifts — the image fades in - \\
// - on load and the skeleton fades out. used by <Screenshot> and <Step image="..."> internally so   - \\
// - every docs visual gets identical loading behaviour without per-call-site noise.                  - \\
import Image                          from 'next/image'
import { useEffect, useRef, useState } from 'react'
import { Skeleton }                   from '@hui-component/skeleton'
import { public_asset_path }          from '@/lib/public_asset_url'

interface props {
  src       : string
  alt       : string
  width     : number
  height    : number
  /** - extra classes applied to the inner <img>. Container styles live on the parent <figure>. - */
  className?: string
}

/**
 * @description framed image with a HeroUI Skeleton placeholder until the bitmap decodes. fades the
 *   real image in on load. handles the cached-before-hydration race by checking the underlying
 *   <img>.complete flag once on mount. also clears the skeleton on error so missing/blocked images
 *   don't shimmer forever.
 * @param   {props} p
 * @returns {JSX.Element}
 */
export function DocsImage({ src, alt, width, height, className }: props) {

  const [loaded, set_loaded] = useState(false)
  const wrap_ref             = useRef<HTMLDivElement>(null)

  useEffect(() => {

    // - cached images can finish before React attaches the onLoad handler — check `.complete` once - \\
    // - so the skeleton doesn't stick on a route revisit.                                           - \\
    const img = wrap_ref.current?.querySelector('img')
    if (img?.complete && img.naturalWidth > 0) set_loaded(true)
  }, [])

  return (
    <div
      ref      ={wrap_ref}
      className="relative w-full"
      style    ={{ aspectRatio: `${width} / ${height}` }}
    >
      {!loaded && (
        <Skeleton
          className="absolute inset-0 h-full w-full rounded-[inherit]"
        />
      )}
      <Image
        src       ={public_asset_path(src)}
        alt       ={alt}
        width     ={width}
        height    ={height}
        onLoad    ={() => set_loaded(true)}
        onError   ={() => set_loaded(true)}
        className ={`h-auto w-full transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'} ${className ?? ''}`}
      />
    </div>
  )
}
