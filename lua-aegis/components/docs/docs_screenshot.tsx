// - <Screenshot> for MDX docs pages. Wraps next/image with a hairline-bordered frame and optional - \\
// - caption. registered globally in mdx-components.tsx so .mdx files can use it without imports.   - \\
import type { ReactNode } from 'react'
import { DocsImage }      from './docs_image'

interface props {
  src      : string
  alt      : string
  /** - figcaption shown under the image, muted. accepts ReactNode so you can include inline code. - */
  caption ?: ReactNode
  /** - intrinsic width/height of the source image — used for next/image aspect-ratio + srcset. - */
  width   ?: number
  height  ?: number
}

/**
 * @description framed screenshot for docs pages. delegates the actual <img> to <DocsImage> so it
 *   gets the shared skeleton-loading behaviour, then wraps it in a hairline-bordered frame with an
 *   optional caption underneath.
 * @returns     JSX figure element
 */
export function Screenshot({ src, alt, caption, width = 1440, height = 900 }: props) {

  return (
    <figure className="my-5">
      <div className="overflow-hidden rounded-lg border border-foreground/10 bg-[oklch(0.18_0_0)]">
        <DocsImage
          src       ={src}
          alt       ={alt}
          width     ={width}
          height    ={height}
        />
      </div>
      {caption && (
        <figcaption className="mt-2 text-center text-[12.5px] leading-relaxed text-foreground/55">
          {caption}
        </figcaption>
      )}
    </figure>
  )
}
