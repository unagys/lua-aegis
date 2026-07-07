// - deterministic public-asset path encoding. client-safe: no node/fs imports here. - \\

const __image_asset_exts = new Set(['.avif', '.gif', '.jpeg', '.jpg', '.png', '.svg', '.webp'])
const __font_asset_exts  = new Set(['.woff', '.woff2'])
const __uuid_pattern     = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * @description true when a path is a root-relative image or font file under /assets
 * @param {string} path - candidate path
 * @returns {boolean}
 */
export function is_public_static_asset_path(path: string): boolean {

  const __pathname = __asset_pathname(path)
  if (!__pathname.startsWith('/assets/')) return false
  const __ext = __extension(__pathname).toLowerCase()
  return __image_asset_exts.has(__ext) || __font_asset_exts.has(__ext)

}

/**
 * @description encode a root-relative /assets image or font path into the public opaque asset route
 * @param {string} path - root-relative public asset path
 * @returns {string} encoded asset path, or the original value when it is not a public static asset
 */
export function public_asset_path(path: string): string {

  if (!is_public_static_asset_path(path)) return path

  const { pathname, suffix } = __split_suffix(path)
  const __parts             = pathname.split('/').filter(Boolean)
  const __section           = __parts[1]
  const __rest              = __parts.slice(2)
  const __file              = __rest.pop()
  if (!__section || !__file) return path

  const __ext          = __extension(__file)
  const __file_stem    = __file.slice(0, __file.length - __ext.length)
  if (__uuid_pattern.test(__section) && __uuid_pattern.test(__file_stem)) return path

  const __section_uuid = __stable_uuid(`section:${__section}`)
  const __file_uuid    = __stable_uuid(`file:${pathname}`)
  const __middle       = __rest.length ? `/${__rest.join('/')}` : ''

  return `/assets/${__section_uuid}${__middle}/${__file_uuid}${__ext}${suffix}`

}

/**
 * @description strip query/hash from an asset path
 * @param {string} path
 * @returns {string}
 */
function __asset_pathname(path: string): string {

  return __split_suffix(path).pathname

}

/**
 * @description split a path into pathname and query/hash suffix
 * @param {string} path
 * @returns {{ pathname: string; suffix: string }}
 */
function __split_suffix(path: string): { pathname: string; suffix: string } {

  const __idxs = [path.indexOf('?'), path.indexOf('#')].filter(i => i >= 0)
  const __idx  = __idxs.length ? Math.min(...__idxs) : -1
  if (__idx < 0) return { pathname: path, suffix: '' }
  return { pathname: path.slice(0, __idx), suffix: path.slice(__idx) }

}

/**
 * @description return the extension from a path segment, including the leading dot
 * @param {string} path
 * @returns {string}
 */
function __extension(path: string): string {

  const __base = path.split('/').pop() ?? path
  const __idx  = __base.lastIndexOf('.')
  return __idx >= 0 ? __base.slice(__idx) : ''

}

/**
 * @description deterministic uuid-shaped hash for stable public asset aliases
 * @param {string} value
 * @returns {string}
 */
function __stable_uuid(value: string): string {

  const [a, b, c, d] = __cyrb128(value)
  const __p1 = __hex(a, 8)
  const __p2 = __hex(b >>> 16, 4)
  const __p3 = __hex((b & 0x0fff) | 0x5000, 4)
  const __p4 = __hex(((c >>> 16) & 0x3fff) | 0x8000, 4)
  const __p5 = `${__hex(c & 0xffff, 4)}${__hex(d, 8)}`
  return `${__p1}-${__p2}-${__p3}-${__p4}-${__p5}`

}

/**
 * @description small deterministic 128-bit hash, adapted for non-cryptographic stable ids
 * @param {string} str
 * @returns {[number, number, number, number]}
 */
function __cyrb128(str: string): [number, number, number, number] {

  let h1 = 1779033703
  let h2 = 3144134277
  let h3 = 1013904242
  let h4 = 2773480762

  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i)
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067)
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233)
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213)
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179)
  }

  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067)
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233)
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213)
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179)

  h1 ^= h2 ^ h3 ^ h4
  h2 ^= h1
  h3 ^= h1
  h4 ^= h1

  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0]

}

/**
 * @description format an unsigned number as zero-padded hex
 * @param {number} value
 * @param {number} width
 * @returns {string}
 */
function __hex(value: number, width: number): string {

  return (value >>> 0).toString(16).padStart(width, '0').slice(-width)

}
