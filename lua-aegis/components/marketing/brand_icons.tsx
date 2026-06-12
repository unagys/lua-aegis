import type { SVGProps } from 'react'

// - real OS brand glyphs for the Analytics "Device Split" row. these are official monochrome marks    - \\
// -  from Material Design Icons (single-path, viewBox 0 0 24 24) — inlined on purpose because neither   - \\
// -  @solar-icons nor @gravity-ui ships the full Windows / Apple / iOS / Android brand set. all four    - \\
// -  share one icon family so they read as a consistent set; color follows currentColor.                - \\

const __glyph = {
  windows: 'M3 12V6.75l6-1.32v6.48zm17-9v8.75l-10 .15V5.21zM3 13l6 .09v6.81l-6-1.15zm17 .25V22l-10-1.91V13.1z',
  apple  : 'M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47c-1.34.03-1.77-.79-3.29-.79c-1.53 0-2 .77-3.27.82c-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51c1.28-.02 2.5.87 3.29.87c.78 0 2.26-1.07 3.81-.91c.65.03 2.47.26 3.64 1.98c-.09.06-2.17 1.28-2.15 3.81c.03 3.02 2.65 4.03 2.68 4.04c-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5c.13 1.17-.34 2.35-1.04 3.19c-.69.85-1.83 1.51-2.95 1.42c-.15-1.15.41-2.35 1.05-3.11',
  macos  : 'M11.995 1H5a4 4 0 0 0 -4 4v14a4 4 0 0 0 4 4h8.566c-0.292 -1.067 -0.559 -2.412 -0.773 -3.78 -0.257 0.02 -0.52 0.03 -0.793 0.03 -3.882 0 -6.337 -2.153 -7.124 -3.334a0.75 0.75 0 0 1 1.248 -0.832c0.546 0.82 2.558 2.666 5.876 2.666 0.199 0 0.392 -0.007 0.58 -0.02a41.46 41.46 0 0 1 -0.314 -3.48H10a0.75 0.75 0 0 1 -0.75 -0.75c0 -4.425 1.767 -9.934 2.745 -12.5Zm3.133 22c-0.312 -1.022 -0.613 -2.478 -0.854 -4.015 2.538 -0.614 4.089 -2.149 4.802 -3.005a0.75 0.75 0 1 0 -1.152 -0.96 7.524 7.524 0 0 1 -3.862 2.471c-0.195 -1.53 -0.312 -2.982 -0.312 -3.991a0.75 0.75 0 0 0 -0.75 -0.75h-2.233c0.197 -4.37 2.01 -9.696 2.839 -11.75H19a4 4 0 0 1 4 4v14a4 4 0 0 1 -4 4h-3.872ZM6.5 6.75a0.75 0.75 0 0 1 0.75 0.75v2a0.75 0.75 0 0 1 -1.5 0v-2a0.75 0.75 0 0 1 0.75 -0.75Zm10.75 0.75a0.75 0.75 0 0 0 -1.5 0v2a0.75 0.75 0 0 0 1.5 0v-2Z',
  android: 'M16.61 15.15c-.46 0-.84-.37-.84-.83s.38-.82.84-.82s.84.36.84.82s-.38.83-.84.83m-9.2 0c-.46 0-.84-.37-.84-.83s.38-.82.84-.82s.83.36.83.82s-.37.83-.83.83m9.5-5.01l1.67-2.88c.09-.17.03-.38-.13-.47c-.17-.1-.38-.04-.45.13l-1.71 2.91A10.15 10.15 0 0 0 12 8.91c-1.53 0-3 .33-4.27.91L6.04 6.91a.334.334 0 0 0-.47-.13c-.17.09-.22.3-.13.47l1.66 2.88C4.25 11.69 2.29 14.58 2 18h20c-.28-3.41-2.23-6.3-5.09-7.86',
}

// - shared inner svg; not exported. keeps the markup in one place. `evenodd` is for glyphs whose - \\
// -  cutouts (e.g. the Finder face) need the even-odd fill rule.                                  - \\
function BrandSvg({ d, evenodd, ...props }: SVGProps<SVGSVGElement> & { d: string; evenodd?: boolean }) {

  const rule = evenodd ? 'evenodd' : undefined

  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...props}>
      <path d={d} fillRule={rule} clipRule={rule} />
    </svg>
  )

}

/**
 * @description Windows brand glyph (currentColor).
 * @param {SVGProps<SVGSVGElement>} props standard svg props (className, width, etc.)
 * @returns {JSX.Element}
 */
export function WindowsIcon(props: SVGProps<SVGSVGElement>) {

  return <BrandSvg d={__glyph.windows} {...props} />

}

/**
 * @description Apple (macOS) brand glyph (currentColor).
 * @param {SVGProps<SVGSVGElement>} props standard svg props (className, width, etc.)
 * @returns {JSX.Element}
 */
export function AppleIcon(props: SVGProps<SVGSVGElement>) {

  return <BrandSvg d={__glyph.apple} {...props} />

}

/**
 * @description macOS brand glyph — the Mac Finder mark (currentColor).
 * @param {SVGProps<SVGSVGElement>} props standard svg props (className, width, etc.)
 * @returns {JSX.Element}
 */
export function MacosIcon(props: SVGProps<SVGSVGElement>) {

  return <BrandSvg d={__glyph.macos} evenodd {...props} />

}

/**
 * @description Android brand glyph (currentColor).
 * @param {SVGProps<SVGSVGElement>} props standard svg props (className, width, etc.)
 * @returns {JSX.Element}
 */
export function AndroidIcon(props: SVGProps<SVGSVGElement>) {

  return <BrandSvg d={__glyph.android} {...props} />

}
