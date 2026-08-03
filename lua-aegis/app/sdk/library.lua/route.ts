// - serves the public SDK key-check library. the readable, HARDENED source lives in                - \\
// - core/loader/sdk_library.lua; here we reflow its REAL Lua tokens into the th.png photo: tokens    - \\
// - fill the image's dark pixels, comment fillers complete them, light pixels stay spaces — so the   - \\
// - served file IS still Lua (just brutal to read) and forms the picture. validated with luaparse;   - \\
// - plain-source fallback on any doubt so the functional library can never break. outside the        - \\
// - middleware matcher → public.                                                                      - \\

import { NextRequest, NextResponse } from 'next/server'
import { createHash }                 from 'node:crypto'
import { join }                      from 'path'
import sharp                         from 'sharp'
import { env }                       from '@/lib/env'
import { tokenize_lua, split_strings, shape_image } from '@/lib/lua_shape'
import { customer_e2e_runtime_origin } from '@core/loader/customer_e2e_build'
import { __sdk_library_build_identity,
         __sdk_library_sha256,
         __sdk_library_source }      from '@core/loader/sdk_library_source.generated'

const __image_path   = join(process.cwd(), 'public', 'musixerexi', 'image.png')

type __parse_fn = (s: string, o?: unknown) => unknown
async function lua_parses(code: string): Promise<boolean> {
  try {
    const m = await import('luaparse') as unknown as { parse?: __parse_fn; default?: { parse?: __parse_fn } }
    const p = m.parse ?? m.default?.parse
    if (!p) return false
    p(code, { luaVersion: '5.1', comments: false, scope: false, locations: false })
    return true
  } catch { return false }
}

// - per-cell ink test: an image with an alpha channel inks its OPAQUE pixels (the logo shape, ignoring - \\
// - the transparent background); a flat image falls back to inking its dark pixels (luminance).         - \\
async function __ink_mask(W: number, H: number, use_alpha: boolean): Promise<boolean[]> {

  if (use_alpha) {
    const { data, info } = await sharp(__image_path).ensureAlpha().resize(W, H, { fit: 'fill' }).raw()
      .toBuffer({ resolveWithObject: true })
    const ch  = info.channels
    const out = new Array<boolean>(W * H)
    for (let i = 0; i < W * H; i++) out[i] = (data as Buffer)[i * ch + ch - 1] >= 128   // - alpha opaque - \\
    return out
  }

  const { data } = await sharp(__image_path).grayscale().normalise().resize(W, H, { fit: 'fill' }).raw()
    .toBuffer({ resolveWithObject: true })
  const lum    = Array.from(data as Buffer)
  const thresh = [...lum].sort((a, b) => a - b)[Math.floor(lum.length * 0.5)]
  return lum.map(v => v <= thresh)

}

/**
 * @description rasterize the source image into per-row ink RUNS for shape_image. when the image has an
 *   alpha channel the LOGO (opaque pixels) is the ink and the transparent background stays empty; the
 *   resolution is sized so the opaque region holds the whole library, with `--[[ ]]` fillers completing
 *   any surplus. flat images fall back to a dark-pixel (luminance) mask.
 * @param {number} code_len - approximate code length (lower bound on ink cells)
 * @returns {Promise<[number, number][][]>} rows → runs → [col, width]
 */
async function image_runs(code_len: number): Promise<[number, number][][]> {

  const meta      = await sharp(__image_path).metadata()
  const aspect    = (meta.height ?? 1) / (meta.width ?? 1)
  const use_alpha = Boolean(meta.hasAlpha)

  // - estimate the ink fraction at a small sample, then size the grid so ink cells ≳ 1.25× the code - \\
  // - (logo fully formed, mostly real code with a little filler). clamp the fraction so we never blow - \\
  // - the resolution on a nearly-empty mask.                                                          - \\
  const __s_w   = 96
  const __s_h   = Math.max(1, Math.round((aspect / 2) * __s_w))
  const __s_ink = (await __ink_mask(__s_w, __s_h, use_alpha)).filter(Boolean).length
  const __frac  = Math.min(0.85, Math.max(0.12, __s_ink / (__s_w * __s_h)))

  const __need = (code_len * 1.25) / __frac
  const W      = Math.max(150, Math.ceil(Math.sqrt(__need / (aspect / 2))))
  const H      = Math.max(1, Math.round((aspect / 2) * W))

  const mask = await __ink_mask(W, H, use_alpha)

  const rows: [number, number][][] = []
  for (let r = 0; r < H; r++) {
    const runs: [number, number][] = []
    let c = 0
    while (c < W) {
      if (mask[r * W + c]) {
        const s = c
        while (c < W && mask[r * W + c]) c++
        runs.push([s, c - s])
      } else { c++ }
    }
    rows.push(runs)
  }
  return rows

}

/**
 * @description GET /sdk/library.lua — serves the th.png-shaped hardened library (real, valid Lua).
 * @param {NextRequest} _req
 * @returns {NextResponse} 200 lua source | 500
 */
export async function GET(_req: NextRequest): Promise<NextResponse> {

  let __src = __sdk_library_source

  let __runtime_base_url: string
  try {
    __runtime_base_url = customer_e2e_runtime_origin(
      env.app_url,
      process.env.LOADER_CUSTOMER_E2E_RUNTIME,
      process.env.E2E_LOADER_ORIGIN,
    )
  } catch {
    return new NextResponse('-- invalid runtime origin\n', {
      status : 500,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }

  __src = __src.replace(/__AEGIS_BASE_URL__/g, __runtime_base_url.replace(/"/g, '\\"'))

  let __out = __src
  try {
    // - split only long strings into `"a".."b"` pieces (chunk 8) so they flow into pixel runs without - \\
    // - shattering short, readable literals — keeps the output looking like real Lua.                  - \\
    const __atoms = split_strings(tokenize_lua(__src), 8)
    const __ink   = __atoms.reduce((a, t) => a + t.length + 1, 0)            // - ~code length - \\
    const __rows  = await image_runs(__ink)
    const __shaped = `${shape_image(__atoms, __rows)}\n`
    if (await lua_parses(__shaped)) __out = __shaped
    else console.log('[ - SDK_LIBRARY - ] shaped output failed parse — serving plain source')
  } catch (e) {
    console.log(`[ - SDK_LIBRARY - ] shaping error, serving plain: ${(e as Error).message}`)
  }

  const __body_sha256 = createHash('sha256').update(__out).digest('hex')

  return new NextResponse(__out, {
    status : 200,
    headers: {
      'Content-Type' : 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=600, s-maxage=3600',
      'X-Lua-Aegis-SDK-Source-SHA256': __sdk_library_sha256,
      'X-Lua-Aegis-SDK-Body-SHA256'  : __body_sha256,
      'X-Lua-Aegis-Build-Identity'   : __sdk_library_build_identity,
      ETag                            : `"${__body_sha256}"`,
    },
  })

}
